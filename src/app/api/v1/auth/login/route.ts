import { hash, verify } from "@node-rs/argon2"
import { eq } from "drizzle-orm"
import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { z } from "zod"
import { adminDb, schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { normalizePhone } from "@/lib/digits"
import { authAttempts, clientIp } from "@/lib/rate-limit"
import { createSessionCookie } from "@/lib/session"

const bodySchema = z.object({
  phone: z.string().trim().min(1),
  password: z.string().min(1),
})

/** پیام یکسان برای شماره اشتباه و رمز اشتباه — تا کاربر شماره‌ها لو نرود */
const INVALID_CREDENTIALS = "شماره موبایل یا رمز عبور نادرست است"

const WINDOW_MS = 15 * 60_000
/**
 * شمارش **پیش از** `verify` است تا درخواست‌های هم‌زمان از سقف رد نشوند. سقفِ خودِ
 * شماره عمداً بالاتر از IP است: با برابر بودنشان، هر کسی با ده رمز غلط کارمندِ
 * واقعی را از هر جای دیگر بیرون نگه می‌داشت؛ پنجاه فقط حدسِ پخش‌شده را می‌گیرد
 */
const attemptLimits = (ip: string, phone: string) => [
  { key: `login-ip:${ip}`, max: 10 },
  { key: `login-phone:${phone}`, max: 50 },
]

/** شمارهٔ ناموجود هم یک `verify` می‌خورد — وگرنه زمانِ پاسخ، ثبت‌بودنِ شماره را لو می‌داد */
let dummyHash: Promise<string> | undefined
const timingDecoy = () => (dummyHash ??= hash("login-timing-decoy"))

const mask = (phone: string) => `***${phone.slice(-4)}`

/** ردِ تلاشِ ناموفق در دفتر هر مستأجری که این شماره در آن حساب دارد */
async function auditLogin(users: Array<{ id: string; tenantId: string }>, action: string, ip: string) {
  for (const u of users)
    await withTenant(u.tenantId, (tx) =>
      tx.insert(schema.auditLogs).values({
        tenantId: u.tenantId,
        userId: null,
        action,
        entity: "user",
        entityId: u.id,
        diff: { ip },
      }),
    ).catch(() => {})
}

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, "شماره موبایل و رمز عبور الزامی است")

  const phone = normalizePhone(parsed.data.phone)
  // x-forwarded-for فقط پشت proxy مطمئن قابل اعتماد است؛ برای همین روی شماره هم شمارنده هست
  const ip = clientIp(request)
  const limited = attemptLimits(ip, phone).map(({ key, max }) => authAttempts.hit(key, max, WINDOW_MS))
  if (limited.some(Boolean)) {
    return jsonError(429, "تلاش‌های بیش از حد؛ چند دقیقه بعد دوباره امتحان کنید")
  }

  // بوت‌استرپ ورود هنوز tenant ندارد، پس RLS جلوی کوئری را می‌گیرد؛
  // تنها جایی است که adminDb به داده کاربران دست می‌زند.
  const rows = await adminDb
    .select()
    .from(schema.users)
    .where(eq(schema.users.phone, phone))
    .limit(10)

  // ابهام چند-مستأجری فقط بعد از احراز موفق رمز مطرح می‌شود — پاسخ قبل از آن oracle است
  const matched = []
  for (const row of rows) {
    if (await verify(row.passwordHash, parsed.data.password)) matched.push(row)
  }
  if (!rows.length) await verify(await timingDecoy(), parsed.data.password)

  if (matched.length === 0) {
    console.warn(JSON.stringify({ event: "login_failed", phone: mask(phone), ip }))
    // ردِ ممیزی (فاز ۵) برای شماره‌ای که حساب دارد — مستأجرش معلوم است.
    // شمارهٔ ناموجود مستأجر ندارد و فقط در لاگ سرور می‌ماند. رمز هرگز ثبت نمی‌شود
    // بدون `await`: نوشتن فقط برای شمارهٔ موجود زمانِ پاسخ را از شمارهٔ ناموجود جدا می‌کرد
    void auditLogin(rows, "login_failed", ip)
    return jsonError(401, INVALID_CREDENTIALS)
  }
  if (matched.length > 1) {
    return jsonError(409, "این شماره در بیش از یک مجموعه ثبت شده است؛ با پشتیبانی تماس بگیرید")
  }

  const user = matched[0]
  // حساب غیرفعال بعد از تأیید رمز رد می‌شود، نه قبلش — وگرنه پاسخ، فعال‌بودنِ
  // یک شماره را لو می‌داد (همان دلیل چک چند-مستأجری بالا)
  if (!user.active) {
    console.warn(JSON.stringify({ event: "login_inactive", phone: mask(phone), ip }))
    void auditLogin([user], "login_inactive", ip)
    return jsonError(403, "این حساب غیرفعال شده است")
  }
  const store = await cookies()
  store.set(
    createSessionCookie({
      uid: user.id,
      tid: user.tenantId,
      role: user.role,
      lineId: user.lineId,
      owner: user.isOwner,
    }),
  )

  await withTenant(user.tenantId, (tx) =>
    tx.insert(schema.auditLogs).values({
      tenantId: user.tenantId,
      userId: user.id,
      action: "login",
      entity: "user",
      entityId: user.id,
    }),
  )

  // این پاسخ کوکی نشست را همراه دارد؛ یک کشِ مشترکِ جلوی اپ بدون این هدر
  // می‌تواند همان را به مرورگرِ دیگری سرو کند
  return NextResponse.json(
    { id: user.id, name: user.name, role: user.role },
    { headers: { "Cache-Control": "no-store, private" } },
  )
}
