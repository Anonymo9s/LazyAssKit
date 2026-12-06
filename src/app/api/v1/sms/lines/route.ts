// خط‌های پیامک (v1.49) — فهرست از سرویس‌دهنده، نقش‌ها از `tenants.config`.
//
// چرا این تقسیم: کدی که ساعت دو بامداد یادآوری صف می‌کند باید **بدون
// رفت‌وبرگشت به سرویس‌دهنده** بداند خط خدماتی کدام است — آن مقدارِ پیکربندی
// است. ولی خطی که مالک ماه بعد می‌خرد باید بدون استقرار در منو بیاید — آن
// موجودیِ زندهٔ سرویس‌دهنده است. هیچ شماره‌ای در کد نیست (`CONTRACTS` §۴).
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { adminDb, schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { toLatinDigits } from "@/lib/digits"
import { fetchSmsCredit, fetchSmsLines, lineRolesOf } from "@/lib/sms"
import {
  AUTO_SMS_KINDS,
  autoSmsEnabledOf,
  instantSmsEnabledOf,
  smsConfigOf,
  type AutoSmsKind,
} from "@/lib/sms-auto"

const tenants = schema.tenants

export const GET = withAuth(async (_request, { session }) => {
  const config = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    return tenant?.config
  })
  const roles = lineRolesOf(config)

  // هر دو خواندنِ بیرونی موازی؛ هیچ‌کدام مانعِ پاسخ نیست
  const [lines, credit] = await Promise.all([fetchSmsLines(), fetchSmsCredit()])

  return NextResponse.json(
    {
      // `null` یعنی سرویس‌دهنده در دسترس نبود — کلاینت به خط‌های پیکربندی‌شده
      // برمی‌گردد و همان‌ها را نشان می‌دهد، نه اینکه صفحه بشکند
      lines,
      credit,
      ...roles,
      autoEnabled: autoSmsEnabledOf(config),
      instantEnabled: instantSmsEnabledOf(config),
    },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
}, ["management", "sales"])

const kindBoolSchema = z.object(
  Object.fromEntries(AUTO_SMS_KINDS.map((k) => [k, z.boolean()])) as Record<AutoSmsKind, z.ZodBoolean>,
)

const rolesSchema = z.object({
  serviceLine: z
    .string()
    .trim()
    .min(3, { error: "خط خدماتی الزامی است" })
    .max(20, { error: "شمارهٔ خط نامعتبر است" }),
  marketingLine: z
    .string()
    .trim()
    .min(3, { error: "خط تبلیغاتی الزامی است" })
    .max(20, { error: "شمارهٔ خط نامعتبر است" }),
  /** ریالِ هر قطعه، کلید = شمارهٔ خط. خالی یعنی «نمی‌دانم»، نه صفر */
  partPrice: z
    .record(
      z.string().max(20),
      z
        .number()
        .int({ error: "قیمت باید عدد صحیح ریال باشد" })
        .min(0, { error: "قیمت نمی‌تواند منفی باشد" })
        .max(1_000_000, { error: "قیمت غیرواقعی است" }),
    )
    .optional(),
  /** روشن/خاموش پیامک‌های عملیاتی — پیش‌فرض همه خاموش */
  autoEnabled: kindBoolSchema.optional(),
  /** ارسال فوری per-kind — پیش‌فرض همه خاموش تا مالک انتخاب کند */
  instantEnabled: kindBoolSchema.optional(),
})

/**
 * نقشِ خط‌ها را می‌نویسد. `adminDb` چون `tenants` فقط پالیسی `select` دارد و
 * `UPDATE` با نقش اپ بی‌صدا صفر ردیف می‌گرفت — همان دلیلِ `tenant-settings`.
 */
export const PUT = withAuth(async (request, { session }) => {
  const parsed = rolesSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  // کاربر ممکن است شماره را فارسی تایپ کند و سرویس‌دهنده فقط لاتین می‌فهمد
  const serviceLine = toLatinDigits(parsed.data.serviceLine)
  const marketingLine = toLatinDigits(parsed.data.marketingLine)

  // اگر فهرست زنده در دسترس بود، خطی که مالِ حساب نیست رد می‌شود. در دسترس
  // نبود، **مانع نمی‌شویم**: قطعیِ یک سرویس بیرونی نباید تنظیمات را قفل کند.
  const lines = await fetchSmsLines()
  if (lines) {
    const unknown = [serviceLine, marketingLine].filter((l) => !lines.includes(l))
    if (unknown.length) return jsonError(400, `این خط روی حساب نیست: ${unknown.join("، ")}`)
  }

  const updated = await adminDb.transaction(async (tx) => {
    const [row] = await tx
      .select({ config: tenants.config })
      .from(tenants)
      .where(eq(tenants.id, session.tid))
      .limit(1)
    if (!row) return null
    const prevSms = smsConfigOf(row.config)
    const autoEnabled = parsed.data.autoEnabled ?? autoSmsEnabledOf(row.config)
    const instantEnabled = parsed.data.instantEnabled ?? instantSmsEnabledOf(row.config)
    const config = {
      ...((row.config ?? {}) as Record<string, unknown>),
      // `snake_case` مثل بقیهٔ کلیدهای این ستون — بقیهٔ کلیدهای sms را نگه می‌داریم
      sms: {
        ...prevSms,
        service_line: serviceLine,
        marketing_line: marketingLine,
        part_price: parsed.data.partPrice ?? {},
        auto_enabled: autoEnabled,
        instant_send: instantEnabled,
      },
    }
    await tx.update(tenants).set({ config, updatedAt: new Date() }).where(eq(tenants.id, session.tid))
    await logAudit(tx, session, {
      action: "update",
      entity: "sms_lines",
      entityId: session.tid,
      diff: { serviceLine, marketingLine, autoEnabled, instantEnabled },
    })
    return {
      serviceLine,
      marketingLine,
      partPrice: parsed.data.partPrice ?? {},
      autoEnabled,
      instantEnabled,
      verified: lines !== null,
    }
  })

  if (!updated) return jsonError(404, "کلینیک پیدا نشد")
  return NextResponse.json(updated)
}, ["management"])
