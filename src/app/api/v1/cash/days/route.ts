// بستنِ صندوقِ روز (۲۰۲۶-۱۰-۰۵ / ص0 / ص4). `GET` می‌گوید کدام روزِ قبلی هنوز باز است و
// کدام روزها بسته‌اند؛ `POST` روزی را می‌بندد؛ `DELETE` بازش می‌کند (soft + دلیل).
// ص4 (toggle ON): منشی رقم برگهٔ کارت‌خوان + کارت‌به‌کارت می‌فرستد؛ اختلاف بدون سقف ذخیره می‌شود.
// منشی تا ۷ روز عقب باز می‌کند؛ قدیمی‌تر فقط مدیر. حذف سخت ممنوع.
import { and, desc, eq, gte, isNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  closeBucketVariance,
  isCashDailyClose,
  needsCloseVarianceReason,
} from "@/lib/cash-daily-close"
import {
  addDays,
  assertCashDayCloseable,
  cashDayCloseReconcileExpected,
  isWithinDeskCashWindow,
  lateEntriesAfterPriorCloses,
  lockCashDay,
  openCashDay,
} from "@/lib/cash-day"
import { isCashExcelLedger } from "@/lib/cash-excel-ledger"
import { isCashLateEntry } from "@/lib/cash-late-entry"
import { isCashSecretaryAmountEdit } from "@/lib/cash-secretary-amount-edit"
import { tehranIsoDate } from "@/lib/date"
import { isHumanManager } from "@/lib/session"

const closes = schema.cashDayCloses
const tenants = schema.tenants
const daySchema = z.object({ day: z.iso.date({ error: "روز نامعتبر است" }) })
const closeBodySchema = z.object({
  day: z.iso.date({ error: "روز نامعتبر است" }),
  posEntered: z.number({ error: "رقم برگهٔ کارت‌خوان نامعتبر است" }).finite().optional(),
  transferEntered: z.number({ error: "رقم کارت‌به‌کارت نامعتبر است" }).finite().optional(),
  varianceReason: z
    .string()
    .trim()
    .max(2000, { error: "دلیل اختلاف بیش از حد بلند است" })
    .optional()
    .nullable(),
  /** ص5: optional note about late-after-prior-close summary (does not rewrite prior closes) */
  lateAfterCloseNote: z
    .string()
    .trim()
    .max(2000, { error: "یادداشت ثبت دیرهنگام بیش از حد بلند است" })
    .optional()
    .nullable(),
})
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Cookie" }

export const GET = withAuth(async (_request, { session }) => {
  const today = tehranIsoDate(new Date())
  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    const dailyClose = isCashDailyClose(tenant?.config)
    const lateEntry = isCashLateEntry(tenant?.config)
    const excelLedger = isCashExcelLedger(tenant?.config)
    const secretaryAmountEdit = isCashSecretaryAmountEdit(tenant?.config)
    return {
      today,
      openDay: await openCashDay(tx, today),
      closed: (
        await tx
          .select({ day: closes.day })
          .from(closes)
          .where(and(gte(closes.day, addDays(today, -400)), isNull(closes.reopenedAt)))
          .orderBy(desc(closes.day))
      ).map((r) => r.day),
      dailyClose,
      lateEntry,
      excelLedger,
      secretaryAmountEdit,
      lateAfterClose: dailyClose ? await lateEntriesAfterPriorCloses(tx, today) : [],
    }
  })
  return NextResponse.json(result, { headers: NO_STORE })
}, ["management", "secretary"])

export const POST = withAuth(async (request, { session }) => {
  // بستنِ صندوق امضای یک آدم است، نه توکنِ یکپارچه‌سازی
  if (!session.uid) return jsonError(403, "بستن صندوق فقط با حساب کاربری ممکن است")
  const raw = await request.json().catch(() => null)
  const parsed = closeBodySchema.safeParse(raw)
  if (!parsed.success) {
    // Legacy clients may send only {day}; fall back to daySchema for clearer error
    const dayOnly = daySchema.safeParse(raw)
    if (!dayOnly.success) return jsonError(400, "روز نامعتبر است")
    return jsonError(400, "بدنهٔ بستن نامعتبر است")
  }
  const { day, posEntered, transferEntered, varianceReason, lateAfterCloseNote } = parsed.data
  const today = tehranIsoDate(new Date())
  if (day > today) return jsonError(400, "روزِ آینده بستنی نیست")
  try {
    await withTenant(session.tid, async (tx) => {
      await lockCashDay(tx, session.tid, day, false)
      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      const redesign = isCashDailyClose(tenant?.config)
      const lateAfterClose = redesign ? await lateEntriesAfterPriorCloses(tx, today) : []
      const lateNote = (lateAfterCloseNote ?? "").trim() || null

      let reconcile: {
        posExpected: number
        posEntered: number
        posVariance: number
        transferExpected: number
        transferEntered: number
        transferVariance: number
        unassignedAmount: number
        varianceReason: string | null
      } | null = null

      if (redesign) {
        if (typeof posEntered !== "number" || typeof transferEntered !== "number") {
          throw new HttpError(400, "رقم برگهٔ کارت‌خوان و کارت‌به‌کارت الزامی است")
        }
        const expected = await cashDayCloseReconcileExpected(tx, day, tenant?.config)
        const posVariance = closeBucketVariance(expected.posExpected, posEntered)
        const transferVariance = closeBucketVariance(expected.transferExpected, transferEntered)
        const why = (varianceReason ?? "").trim()
        if (needsCloseVarianceReason(posVariance, transferVariance) && !why) {
          throw new HttpError(400, "دلیل اختلاف الزامی است")
        }
        reconcile = {
          posExpected: expected.posExpected,
          posEntered,
          posVariance,
          transferExpected: expected.transferExpected,
          transferEntered,
          transferVariance,
          unassignedAmount: expected.unassigned,
          varianceReason: why || null,
        }
      }

      // به ترتیب: روزِ تازه‌تر تا وقتی روزِ قبلی باز است بسته نمی‌شود
      const open = await openCashDay(tx, today)
      if (open && day > open) throw new HttpError(409, `اول صندوق روز ${open} را ببندید`)
      // نوبت باز / خدمت تأییدنشده → 409؛ ماندهٔ پرداخت‌نشده عمداً مجاز است (v1.91)
      await assertCashDayCloseable(tx, day)
      const [existing] = await tx
        .select({
          id: closes.id,
          reopenedAt: closes.reopenedAt,
        })
        .from(closes)
        .where(eq(closes.day, day))
        .limit(1)
      if (existing && !existing.reopenedAt) return

      const reconcileCols = reconcile
        ? {
            posExpected: reconcile.posExpected,
            posEntered: reconcile.posEntered,
            posVariance: reconcile.posVariance,
            transferExpected: reconcile.transferExpected,
            transferEntered: reconcile.transferEntered,
            transferVariance: reconcile.transferVariance,
            unassignedAmount: reconcile.unassignedAmount,
            varianceReason: reconcile.varianceReason,
          }
        : {
            posExpected: null,
            posEntered: null,
            posVariance: null,
            transferExpected: null,
            transferEntered: null,
            transferVariance: null,
            unassignedAmount: null,
            varianceReason: null,
          }

      if (existing?.reopenedAt) {
        // بستنِ دوباره روی همان ردیف — تاریخچهٔ بستن قبلی در audit مانده
        await tx
          .update(closes)
          .set({
            closedBy: session.uid,
            createdAt: new Date(),
            reopenedAt: null,
            reopenedBy: null,
            reopenReason: null,
            ...reconcileCols,
          })
          .where(eq(closes.id, existing.id))
        await logAudit(tx, session, {
          action: "create",
          entity: "cash_day_close",
          entityId: existing.id,
          diff: {
            day,
            reclosed: true,
            ...(reconcile ?? {}),
            ...(lateAfterClose.length
              ? { lateAfterClose, lateAfterCloseNote: lateNote }
              : lateNote
                ? { lateAfterCloseNote: lateNote }
                : {}),
          },
        })
        return
      }
      const [created] = await tx
        .insert(closes)
        .values({
          tenantId: session.tid,
          day,
          closedBy: session.uid,
          ...reconcileCols,
        })
        .returning({ id: closes.id })
      if (!created) return
      await logAudit(tx, session, {
        action: "create",
        entity: "cash_day_close",
        entityId: created.id,
        diff: {
          day,
          ...(reconcile ?? {}),
          ...(lateAfterClose.length
            ? { lateAfterClose, lateAfterCloseNote: lateNote }
            : lateNote
              ? { lateAfterCloseNote: lateNote }
              : {}),
        },
      })
    })
    return NextResponse.json({ day, closed: true }, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])

/**
 * بازکردنِ دوبارهٔ روزِ بسته (ص0): soft — ردیف پاک نمی‌شود.
 * منشی فقط داخل پنجرهٔ ۷روزه؛ مدیر هر روز گذشته. `reason` اجباری.
 */
export const DELETE = withAuth(async (request, { session }) => {
  if (!session.uid) return jsonError(403, "بازکردن صندوق فقط با حساب کاربری ممکن است")
  const url = new URL(request.url)
  const reasonRaw = (url.searchParams.get("reason") ?? "").trim()
  if (!reasonRaw || reasonRaw.length > 2000) return jsonError(400, "دلیل بازکردن الزامی است")
  const reason = reasonRaw
  const parsed = daySchema.safeParse({ day: url.searchParams.get("day") })
  if (!parsed.success) return jsonError(400, "روز نامعتبر است")
  const { day } = parsed.data
  const today = tehranIsoDate(new Date())
  const manager = isHumanManager(session)
  if (!manager && !isWithinDeskCashWindow(day, today)) {
    return jsonError(403, "بازکردن روزهای قدیمی‌تر از هفت روز فقط با دسترسی مدیر ممکن است")
  }
  try {
    const opened = await withTenant(session.tid, async (tx) => {
      await lockCashDay(tx, session.tid, day, false)
      const [row] = await tx
        .select({ id: closes.id, reopenedAt: closes.reopenedAt })
        .from(closes)
        .where(and(eq(closes.day, day), isNull(closes.reopenedAt)))
        .limit(1)
      if (!row) return false
      const now = new Date()
      await tx
        .update(closes)
        .set({
          reopenedAt: now,
          reopenedBy: session.uid,
          reopenReason: reason,
        })
        .where(eq(closes.id, row.id))
      await logAudit(tx, session, {
        action: "reopen",
        entity: "cash_day_close",
        entityId: row.id,
        diff: { day, reason, reopenedAt: now.toISOString(), reopenedBy: session.uid },
      })
      return true
    })
    if (!opened) return jsonError(404, "این روز بسته نشده است")
    return NextResponse.json({ day, closed: false })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
