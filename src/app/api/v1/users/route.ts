// مدیریت کاربران — فقط مالک سیستم (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
//
// «مدیر» عادی همهٔ کار درمانی و مالی را می‌بیند ولی کاربر نمی‌سازد و توکن API
// نمی‌دهد؛ آن دو در اختیار مالک می‌مانند.
import { asc, eq } from "drizzle-orm"
import { hash } from "@node-rs/argon2"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { storablePhone } from "@/lib/digits"
import { isUniqueViolation } from "@/lib/patient-code"
import { userCreateSchema } from "@/lib/schemas"
import { assertProviderFits, uniqueMessage } from "@/lib/user-db"

const users = schema.users
const providers = schema.providers

/** هش رمز هرگز از این مسیر بیرون نمی‌رود */
const listColumns = {
  id: users.id,
  name: users.name,
  phone: users.phone,
  role: users.role,
  lineId: users.lineId,
  providerId: users.providerId,
  isOwner: users.isOwner,
  active: users.active,
  hiddenTabs: users.hiddenTabs,
  createdAt: users.createdAt,
}

export const GET = withAuth(
  async (_request, { session }) => {
    const rows = await withTenant(session.tid, (tx) =>
      tx
        .select({ ...listColumns, providerName: providers.name })
        .from(users)
        .leftJoin(providers, eq(providers.id, users.providerId))
        .orderBy(asc(users.createdAt), users.id),
    )
    return NextResponse.json(rows)
  },
  ["management"],
  true,
)

export const POST = withAuth(
  async (request, { session }) => {
    const parsed = userCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    // نقش «لاین» بدون لاین هیچ‌چیز نمی‌بیند — حساب مرده نساز
    if (body.role === "line" && !body.lineId) {
      return jsonError(400, "برای نقش پزشک/لاین باید لاین را مشخص کنید")
    }

    const passwordHash = await hash(body.password)
    try {
      const row = await withTenant(session.tid, async (tx) => {
        if (body.lineId) {
          const [line] = await tx
            .select({ id: schema.serviceLines.id })
            .from(schema.serviceLines)
            .where(eq(schema.serviceLines.id, body.lineId))
            .limit(1)
          if (!line) throw new HttpError(400, "لاین پیدا نشد")
        }
        if (body.providerId) await assertProviderFits(tx, body.providerId, body.lineId ?? null)

        const [inserted] = await tx
          .insert(users)
          .values({
            tenantId: session.tid,
            name: body.name,
            phone: storablePhone(body.phone),
            passwordHash,
            role: body.role,
            lineId: body.lineId ?? null,
            providerId: body.providerId ?? null,
            // مالک تازه از این مسیر ساخته نمی‌شود؛ ارتقا فقط از دیتابیس
            isOwner: false,
          })
          .returning(listColumns)

        await logAudit(tx, session, {
          action: "create",
          entity: "user",
          entityId: inserted.id,
          // رمز و هشش هرگز در `audit` نمی‌نشیند
          diff: {
            name: body.name,
            phone: inserted.phone,
            role: body.role,
            lineId: body.lineId ?? null,
            providerId: body.providerId ?? null,
          },
        })
        return inserted
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      // دو قید یکتا روی `users` است؛ پیامِ «شماره تکراری» برای برخوردِ
      // ارائه‌دهنده دروغ می‌گفت و مالک دنبال شماره می‌گشت
      if (isUniqueViolation(error)) return jsonError(409, uniqueMessage(error))
      throw error
    }
  },
  ["management"],
  true,
)
