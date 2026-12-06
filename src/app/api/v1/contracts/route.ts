import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"
import { logAudit } from "@/lib/audit"
import { lineScopesOverlap } from "@/lib/contract-scope"
import { contractCreateSchema } from "@/lib/schemas"
import { CONTRACT_CONFLICTS, isPercentRule, isRentRule } from "@/lib/settlement"
import { assertPeriodsOpen } from "@/lib/settlement-db"

const contracts = schema.contracts

/** قراردادها مالی‌اند — فقط مدیریت و فروش (خواندن، قرارداد #9) */
export const GET = withAuth(async (request, { session }) => {
  const provider = new URL(request.url).searchParams.get("provider")
  if (provider && !z.uuid().safeParse(provider).success) return jsonError(400, "ارائه‌دهنده نامعتبر است")

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select()
      .from(contracts)
      .where(provider ? eq(contracts.providerId, provider) : undefined)
      .orderBy(desc(contracts.effectiveFrom), contracts.id),
  )
  return NextResponse.json(rows)
}, ["management", "sales"])

export const POST = withAuth(async (request, { session }) => {
  // تغییرِ مستقیمِ پولِ تسویه کارِ مدیرِ انسانی است، نه توکنِ `baryon` (فاز ۲)
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
  const parsed = contractCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [provider] = await tx
        .select({ id: schema.providers.id })
        .from(schema.providers)
        .where(eq(schema.providers.id, body.providerId))
        .limit(1)
      if (!provider) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")

      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${session.tid + ":contracts:" + body.providerId}))`)
      const from = new Date(body.effectiveFrom)
      const to = body.effectiveTo ? new Date(body.effectiveTo) : null

      // Legacy category fields kept for display; settlement uses lineId (LAZ-84)
      let serviceCategory = body.serviceCategory ?? null
      const categoryId = body.categoryId ?? null
      if (categoryId) {
        const [cat] = await tx
          .select({ id: schema.serviceCategories.id, name: schema.serviceCategories.name })
          .from(schema.serviceCategories)
          .where(eq(schema.serviceCategories.id, categoryId))
          .limit(1)
        if (!cat) throw new HttpError(400, "دسته پیدا نشد")
        serviceCategory = serviceCategory ?? cat.name
      }

      const lineId = body.lineId ?? null
      if (lineId) {
        const [line] = await tx
          .select({ id: schema.serviceLines.id })
          .from(schema.serviceLines)
          .where(eq(schema.serviceLines.id, lineId))
          .limit(1)
        if (!line) throw new HttpError(400, "لاین پیدا نشد")
      }

      const conflictTypes = (CONTRACT_CONFLICTS[body.ruleType] ?? [body.ruleType]) as Array<
        (typeof contracts.ruleType.enumValues)[number]
      >
      const candidates = await tx
        .select()
        .from(contracts)
        .where(
          and(
            eq(contracts.providerId, body.providerId),
            inArray(contracts.ruleType, conflictTypes),
            to ? lt(contracts.effectiveFrom, to) : sql`true`,
            or(isNull(contracts.effectiveTo), gt(contracts.effectiveTo, from)),
          ),
        )

      for (const other of candidates) {
        if (isRentRule(body.ruleType) && isRentRule(other.ruleType)) {
          throw new HttpError(409, "اجارهٔ فعالِ هم‌پوشان برای این ارائه‌دهنده وجود دارد — اول آن را پایان بدهید")
        }
        if (isPercentRule(body.ruleType) && isPercentRule(other.ruleType)) {
          const overlaps = lineScopesOverlap(lineId, other.lineId)
          const locClash =
            (body.locationContext ?? null) === (other.locationContext ?? null) ||
            body.locationContext == null ||
            other.locationContext == null
          if (overlaps && locClash) {
            throw new HttpError(
              409,
              "قرارداد درصدی با دامنهٔ لاین هم‌پوشان در این بازه وجود دارد — دامنه‌ها نباید روی هم بیفتند",
            )
          }
        }
      }

      // Exactly one percent may be global (no lineId)
      if (isPercentRule(body.ruleType) && lineId == null) {
        const otherGlobal = candidates.filter(
          (c) => isPercentRule(c.ruleType) && c.lineId == null,
        )
        if (otherGlobal.length > 0) {
          throw new HttpError(409, "فقط یک قرارداد درصدیِ بدون دامنهٔ لاین مجاز است")
        }
      }

      await assertPeriodsOpen(tx, from, to ?? new Date())

      const [inserted] = await tx
        .insert(contracts)
        .values({
          tenantId: session.tid,
          providerId: body.providerId,
          ruleType: body.ruleType,
          rate: body.rate,
          rentAmount: null,
          serviceCategory,
          categoryId,
          lineId,
          locationContext: body.locationContext ?? null,
          effectiveFrom: new Date(body.effectiveFrom),
          effectiveTo: body.effectiveTo ? new Date(body.effectiveTo) : null,
        })
        .returning()
      await logAudit(tx, session, { action: "create", entity: "contract", entityId: inserted.id, diff: body })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
