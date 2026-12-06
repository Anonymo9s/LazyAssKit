// Account role/password remain immutable through the application DB grants.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { storablePhone } from "@/lib/digits"
import { isUniqueViolation, pgCode } from "@/lib/patient-code"
import { userPatchSchema } from "@/lib/schemas"
import { assertProviderFits, assertDeactivation, userForChange, uniqueMessage } from "@/lib/user-db"

const users = schema.users
type Context = { params: Promise<{ id: string }> }

export const PATCH = withAuth<Context>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = userPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  try {
    const row = await withTenant(session.tid, async (tx) => {
      const current = await userForChange(tx, session, id)
      if (body.active === false) await assertDeactivation(tx, session, current)
      if (body.lineId !== undefined || body.providerId !== undefined) {
        const lineId = body.lineId !== undefined ? body.lineId : current.lineId
        const providerId = body.providerId !== undefined ? body.providerId : current.providerId
        if (current.role === "line" && !lineId) throw new HttpError(400, "برای نقش پزشک/لاین باید لاین را مشخص کنید")
        if (lineId) {
          const [line] = await tx.select({ id: schema.serviceLines.id }).from(schema.serviceLines).where(eq(schema.serviceLines.id, lineId)).limit(1)
          if (!line) throw new HttpError(400, "لاین پیدا نشد")
        }
        if (providerId) await assertProviderFits(tx, providerId, lineId)
      }
      const [updated] = await tx.update(users).set({
        updatedAt: new Date(),
        ...(body.name !== undefined && { name: body.name }),
        ...(body.phone !== undefined && { phone: storablePhone(body.phone) }),
        ...(body.lineId !== undefined && { lineId: body.lineId }),
        ...(body.providerId !== undefined && { providerId: body.providerId }),
        ...(body.active !== undefined && { active: body.active }),
        ...(body.hiddenTabs !== undefined && { hiddenTabs: body.hiddenTabs }),
      }).where(eq(users.id, id)).returning({ id: users.id, name: users.name, phone: users.phone,
        role: users.role, lineId: users.lineId, providerId: users.providerId, active: users.active, isOwner: users.isOwner,
        hiddenTabs: users.hiddenTabs })
      await logAudit(tx, session, { action: "update", entity: "user", entityId: id, diff: body })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    if (isUniqueViolation(error)) return jsonError(409, uniqueMessage(error))
    throw error
  }
}, ["management"], true)

/**
 * پیش‌فرض غیرفعال‌سازی. `?hard=1` (۲۰۲۶-۰۹-۳۰) حذفِ واقعی است — فقط وقتی هیچ
 * ردیفی (حسابرسی، پرداخت، پیگیری، …) به این حساب اشاره نکند؛ وگرنه `409` و
 * حساب دست‌نخورده می‌ماند تا تاریخچه دروغ نشود.
 */
export const DELETE = withAuth<Context>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const hard = new URL(request.url).searchParams.get("hard") === "1"
  try {
    const row = await withTenant(session.tid, async (tx) => {
      const target = await userForChange(tx, session, id)
      await assertDeactivation(tx, session, target)
      if (hard) {
        // ردِ حسابرسیِ حذف **قبل** از حذف و بدون اشاره به ردیفِ حذف‌شونده
        await logAudit(tx, session, { action: "delete", entity: "user", entityId: null, diff: { userId: id, name: target.name, role: target.role } })
        try {
          await tx.transaction(async (sp) => { await sp.delete(users).where(eq(users.id, id)) })
        } catch (error) {
          const code = pgCode(error) ?? pgCode((error as { cause?: unknown })?.cause)
          if (code === "23503")
            throw new HttpError(409, "این حساب سابقه دارد (حسابرسی، پرداخت یا پیگیری) و حذف نمی‌شود — غیرفعالش کنید")
          throw error
        }
        return { id, name: target.name, deleted: true }
      }
      const [updated] = await tx.update(users).set({ active: false, updatedAt: new Date() }).where(eq(users.id, id))
        .returning({ id: users.id, name: users.name, active: users.active })
      await logAudit(tx, session, { action: "deactivate", entity: "user", entityId: id, diff: { name: target.name, role: target.role } })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"], true)
