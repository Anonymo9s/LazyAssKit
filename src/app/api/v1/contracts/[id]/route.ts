import { and, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"
import { logAudit } from "@/lib/audit"
import { lineScopesOverlap } from "@/lib/contract-scope"
import { contractPatchSchema } from "@/lib/schemas"
import {
  CONTRACT_CONFLICTS,
  isPercentRule,
  isRentRule,
  normalizeRuleType,
  type ContractRuleType,
} from "@/lib/settlement"
import { assertPeriodsOpen } from "@/lib/settlement-db"

const contracts = schema.contracts

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = contractPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [current] = await tx
        .select()
        .from(contracts)
        .where(eq(contracts.id, id))
        .limit(1)
        .for("update")
      if (!current) throw new HttpError(404, "قرارداد پیدا نشد")

      const kind = normalizeRuleType(current.ruleType as ContractRuleType)
      if (body.rate !== undefined && kind !== "rent" && body.rate > 100)
        throw new HttpError(400, "نرخ درصدی نمی‌تواند از ۱۰۰ بیشتر باشد")
      if (body.rate !== undefined && kind === "rent" && !Number.isInteger(body.rate))
        throw new HttpError(400, "اجاره ماهانه باید عدد صحیح ریالی باشد")
      if (
        (body.serviceCategory !== undefined ||
          body.categoryId !== undefined ||
          body.lineId !== undefined ||
          body.locationContext !== undefined) &&
        !isPercentRule(current.ruleType as ContractRuleType)
      )
        throw new HttpError(400, "دامنهٔ لاین و محل فقط برای قراردادهای درصدی معنا دارد")

      if (body.lineId) {
        const [line] = await tx
          .select({ id: schema.serviceLines.id })
          .from(schema.serviceLines)
          .where(eq(schema.serviceLines.id, body.lineId))
          .limit(1)
        if (!line) throw new HttpError(400, "لاین پیدا نشد")
      }

      const effectiveTo =
        body.effectiveTo === undefined ? undefined : body.effectiveTo ? new Date(body.effectiveTo) : null
      if (effectiveTo && effectiveTo.getTime() <= current.effectiveFrom.getTime())
        throw new HttpError(400, "تاریخ پایان باید بعد از شروع باشد")

      const until = (d: Date | null) => (d ?? new Date()).getTime()
      const termsChange =
        body.rate !== undefined ||
        body.serviceCategory !== undefined ||
        body.categoryId !== undefined ||
        body.lineId !== undefined ||
        body.locationContext !== undefined
      if (termsChange)
        await assertPeriodsOpen(tx, current.effectiveFrom, new Date(until(current.effectiveTo)))
      if (effectiveTo !== undefined && until(effectiveTo) !== until(current.effectiveTo)) {
        const [a, b] = [until(current.effectiveTo), until(effectiveTo)].sort((x, y) => x - y)
        await assertPeriodsOpen(tx, new Date(a), new Date(b))
      }

      if (current.ruleType !== "referral_pct") {
        const scopeChange =
          body.serviceCategory !== undefined ||
          body.categoryId !== undefined ||
          body.lineId !== undefined ||
          body.locationContext !== undefined
        const oldEnd = current.effectiveTo
        const newEnd = effectiveTo === undefined ? oldEnd : effectiveTo
        const grows = oldEnd !== null && (newEnd === null || newEnd.getTime() > oldEnd.getTime())
        if (scopeChange || grows) {
          const from = scopeChange ? current.effectiveFrom : oldEnd!
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${session.tid + ":contracts:" + current.providerId}))`,
          )
          const conflictTypes = (CONTRACT_CONFLICTS[current.ruleType] ?? [current.ruleType]) as Array<
            (typeof contracts.ruleType.enumValues)[number]
          >
          const candidates = await tx
            .select()
            .from(contracts)
            .where(
              and(
                ne(contracts.id, id),
                eq(contracts.providerId, current.providerId),
                inArray(contracts.ruleType, conflictTypes),
                newEnd ? lt(contracts.effectiveFrom, newEnd) : sql`true`,
                or(isNull(contracts.effectiveTo), gt(contracts.effectiveTo, from)),
              ),
            )

          const nextLineId = body.lineId === undefined ? current.lineId : body.lineId
          const nextLoc =
            body.locationContext === undefined ? current.locationContext : body.locationContext

          for (const other of candidates) {
            if (isRentRule(current.ruleType as ContractRuleType) && isRentRule(other.ruleType as ContractRuleType)) {
              throw new HttpError(409, "این تغییر با اجارهٔ فعالِ دیگری هم‌پوشان می‌شود")
            }
            if (
              isPercentRule(current.ruleType as ContractRuleType) &&
              isPercentRule(other.ruleType as ContractRuleType)
            ) {
              const overlaps = lineScopesOverlap(nextLineId, other.lineId)
              const locClash =
                nextLoc === other.locationContext || nextLoc == null || other.locationContext == null
              if (overlaps && locClash) {
                throw new HttpError(409, "این تغییر با قرارداد درصدیِ هم‌دامنه هم‌پوشان می‌شود")
              }
            }
          }
        }
      }

      const [updated] = await tx
        .update(contracts)
        .set({
          rate: body.rate ?? undefined,
          serviceCategory: body.serviceCategory === undefined ? undefined : body.serviceCategory,
          categoryId: body.categoryId === undefined ? undefined : body.categoryId,
          lineId: body.lineId === undefined ? undefined : body.lineId,
          locationContext: body.locationContext === undefined ? undefined : body.locationContext,
          effectiveTo,
          updatedAt: new Date(),
        })
        .where(eq(contracts.id, id))
        .returning()
      if (!updated) throw new HttpError(409, "به‌روزرسانی قرارداد انجام نشد")
      await logAudit(tx, session, { action: "update", entity: "contract", entityId: id, diff: body })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  try {
    const removed = await withTenant(session.tid, async (tx) => {
      const [current] = await tx.select().from(contracts).where(eq(contracts.id, id)).limit(1).for("update")
      if (!current) throw new HttpError(404, "قرارداد پیدا نشد")
      const [used] = await tx
        .select({ id: schema.serviceRecords.id })
        .from(schema.serviceRecords)
        .where(
          and(
            eq(schema.serviceRecords.providerId, current.providerId),
            gte(schema.serviceRecords.performedAt, current.effectiveFrom),
            current.effectiveTo ? lt(schema.serviceRecords.performedAt, current.effectiveTo) : undefined,
          ),
        )
        .limit(1)
      if (used)
        throw new HttpError(409, "در بازه این قرارداد خدمت ثبت شده — به‌جای حذف، تاریخ پایان بگذارید")
      await assertPeriodsOpen(tx, current.effectiveFrom, current.effectiveTo ?? new Date())

      const [row] = await tx.delete(contracts).where(eq(contracts.id, id)).returning()
      if (!row) throw new HttpError(404, "قرارداد پیدا نشد")
      await logAudit(tx, session, { action: "delete", entity: "contract", entityId: id, diff: row })
      return row
    })
    return NextResponse.json(removed)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
