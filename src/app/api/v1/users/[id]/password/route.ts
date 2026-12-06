// بازنشانی رمز کاربر — فقط مالک سیستم.
//
// چرا این مسیر هست: رمز از مسیر عادی ویرایش‌پذیر نیست و حسابِ جایگزین به قید
// یکتای (tenant, phone) می‌خورد — رمزِ فراموش‌شده یعنی شمارهٔ آن کاربر برای
// همیشه می‌سوخت. بازنشانی فقط به دست مالک، بن‌بست را باز می‌کند.
//
// چرا `adminDb` و نه `withTenant`: نقش اپ عمداً `UPDATE` روی `password_hash`
// ندارد (`migration 0002` §۴ — «از مسیر جریان‌های admin با نقش جدا») و همین
// نقش admin همان مسیرِ پیش‌بینی‌شده است. `RLS` روی این اتصال دور زده می‌شود،
// پس قید مستأجر **صریح** در `WHERE` می‌نشیند — بدون آن، مالکِ یک تنانت رمزِ
// کاربرِ تنانت دیگر را عوض می‌کرد.
//
// ابطال نشست: سازوکار ابطال فقط `active` را می‌بیند (CONTRACTS v1.26)؛ نشست
// کوکی بی‌حالت است، پس نشست‌های بازِ کاربر تا سقف ۱۲ ساعت معتبر می‌مانند —
// همان ریسکِ پذیرفته‌شدهٔ «تغییر رمز» در v1.26.
import { and, eq } from "drizzle-orm"
import { hash } from "@node-rs/argon2"
import { NextResponse } from "next/server"
import { z } from "zod"
import { adminDb, schema } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { userPasswordResetSchema } from "@/lib/schemas"

const users = schema.users

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = userPasswordResetSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

    const passwordHash = await hash(parsed.data.password)
    const row = await adminDb.transaction(async (tx) => {
      const [updated] = await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(and(eq(users.id, id), eq(users.tenantId, session.tid)))
        .returning({ id: users.id, name: users.name })
      if (!updated) return null
      // رمز و هشش هرگز در `audit` نمی‌نشیند — همان قاعدهٔ ساخت کاربر
      await logAudit(tx, session, {
        action: "reset_password",
        entity: "user",
        entityId: id,
        diff: { name: updated.name },
      })
      return updated
    })
    if (!row) return jsonError(404, "کاربر پیدا نشد")
    return NextResponse.json({ id: row.id })
  },
  ["management"],
  true,
)
