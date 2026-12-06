// ویرایش و حذفِ یک دریافتیِ دوره — مدیرِ انسانی؛ منشی با پرچم
// `cashSecretaryAmountEdit` فقط امروزِ باز (ویرایش، بدون حذف).
//
// آینهٔ `PATCH|DELETE /payments/:id`: روزِ صندوق، مبلغ، روش و توضیح عوض می‌شوند
// و ردیف حذف می‌شود. `paid_amount` کشِ همین ردیف‌هاست و هم‌زمان جابه‌جا می‌شود.
// نقدِ دوره در ماهِ دریافت تسویه می‌شود و چک/نسیه در ماهِ سررسید. ماهِ قبل و بعد هر دو باید باز باشند.
// ردیفِ استرداد و دورهٔ لغوشده فقط روز/روش/توضیح می‌گیرند — مبلغشان بخشی از
// حسابِ لغو است.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant, type Tx } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { packagePaymentPatchSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"
import { isHumanManager, type SessionPayload } from "@/lib/session"
import { packagePaymentPeriodAts, packageSettlementAt } from "@/lib/settlement"
import { assertPeriodsOpen } from "@/lib/settlement-db"
import { isDeferredMethod } from "@/lib/visit-types"
import { cashDayInstant, lockCashDay } from "@/lib/cash-day"
import { tehranIsoDate } from "@/lib/date"
import {
  assertPaymentDeleteAllowed,
  assertPaymentPatchAllowed,
  assertSecretaryAmountOnlyPatch,
  MANAGER_ONLY,
  paymentEditActorGate,
} from "@/lib/payment-edit-auth"

const patientPackages = schema.patientPackages
const packagePayments = schema.packagePayments
const tenants = schema.tenants
const LOCKED_AMOUNT = "مبلغِ استرداد یا دورهٔ لغوشده عوض نمی‌شود؛ فقط روز، روش و توضیح"

type Params = { params: Promise<{ id: string; paymentId: string }> }

/** روزِ صندوقِ ردیف بدون قفل — فقط برای گرفتنِ قفلِ روز پیش از قفلِ ردیف */
async function rowDay(tx: Tx, packageId: string, paymentId: string): Promise<string> {
  const [row] = await tx
    .select({ at: packagePayments.createdAt })
    .from(packagePayments)
    .where(and(eq(packagePayments.id, paymentId), eq(packagePayments.patientPackageId, packageId)))
    .limit(1)
  if (!row) throw new HttpError(404, "دریافتی پیدا نشد")
  return tehranIsoDate(row.at)
}

/** ردیف و دوره‌اش با قفل، داخل دامنهٔ مالکیتِ بیمار */
async function lockRow(tx: Tx, session: SessionPayload, packageId: string, paymentId: string) {
  const [row] = await tx
    .select({ payment: packagePayments, pkg: patientPackages })
    .from(packagePayments)
    .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
    .innerJoin(schema.patients, eq(schema.patients.id, patientPackages.patientId))
    .where(
      and(
        eq(packagePayments.id, paymentId),
        eq(packagePayments.patientPackageId, packageId),
        ownerWriteScope(session, schema.patients.originLineId),
      ),
    )
    .limit(1)
    .for("update", { of: [patientPackages, packagePayments] })
  if (!row) throw new HttpError(404, "دریافتی پیدا نشد")
  return row
}

function ids(params: { id: string; paymentId: string }) {
  return z.uuid().safeParse(params.id).success && z.uuid().safeParse(params.paymentId).success
}

export const PATCH = withAuth<Params>(async (request, { params, session }) => {
  const p = await params
  if (session.role === "secretary" && !isHumanManager(session)) {
    try {
      const allowed = await withTenant(session.tid, async (tx) => {
        const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
        return paymentEditActorGate(session, tenant?.config).secretaryEdit
      })
      if (!allowed) return jsonError(403, MANAGER_ONLY)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  }
  if (!ids(p)) return jsonError(400, "شناسه نامعتبر است")
  const parsed = packagePaymentPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  const today = tehranIsoDate(new Date())
  if (body.cashDay && body.cashDay > today) return jsonError(400, "روز صندوق نمی‌تواند در آینده باشد")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [tenantCfg] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      // قفلِ روزها پیش از چکِ بسته بودن و قفلِ ردیف — همان ترتیبِ `PATCH /payments/:id`
      const fromDay = await rowDay(tx, p.id, p.paymentId)
      const toDay = body.cashDay ?? fromDay
      for (const d of [...new Set([fromDay, toDay])].sort()) await lockCashDay(tx, session.tid, d, true)
      const gate = await assertPaymentPatchAllowed(tx, {
        session,
        config: tenantCfg?.config,
        paymentDay: fromDay,
        today,
        bodyCashDay: body.cashDay,
      })
      // مبلغ و روزِ صندوق ماهِ دریافت را عوض می‌کنند. روش و سررسید بعد از قفلِ
      // ردیف سنجیده می‌شوند، چون ماهِ تسویهٔ چک همان سررسیدِ ذخیره‌شده است.
      if (body.amount !== undefined || toDay !== fromDay)
        for (const d of [...new Set([fromDay, toDay])].sort())
          await assertPeriodsOpen(tx, cashDayInstant(d), cashDayInstant(d))
      const { payment: current, pkg } = await lockRow(tx, session, p.id, p.paymentId)
      if (tehranIsoDate(current.createdAt) !== fromDay) throw new HttpError(409, "این ردیف همین حالا تغییر کرد؛ دوباره امتحان کنید")
      assertSecretaryAmountOnlyPatch({ gate, kind: current.kind, body })

      const amount = body.amount ?? current.amount
      if (amount !== current.amount && (current.kind !== "payment" || pkg.canceledAt))
        throw new HttpError(409, LOCKED_AMOUNT)
      const paidAfter = pkg.paidAmount - current.amount + amount
      if (amount !== current.amount) {
        if (paidAfter > pkg.priceAtSale) throw new HttpError(400, "با این مبلغ، دریافتی از قیمت دوره بیشتر می‌شود")
        // کش ممکن است با اصلاحِ دستیِ قدیمی از دفتر کمتر باشد؛ منفی‌شدن یعنی ناسازگاری
        if (paidAfter < 0) throw new HttpError(409, "جمعِ دریافتیِ این دوره با دفترش نمی‌خواند؛ با پشتیبانی هماهنگ کنید")
      }

      const createdAt =
        toDay === fromDay ? current.createdAt : toDay === today ? new Date() : cashDayInstant(toDay)
      const method = body.method ?? current.method
      if (body.dueDate && !isDeferredMethod(method))
        throw new HttpError(400, "فقط چک و نسیه سررسید می‌گیرند")
      const dueDate = !isDeferredMethod(method)
        ? null
        : body.dueDate !== undefined
          ? body.dueDate
          : current.dueDate
      const beforeAt = packageSettlementAt({
        method: current.method,
        kind: current.kind,
        createdAt: current.createdAt,
        dueDate: current.dueDate,
      })
      const afterAt = packageSettlementAt({ method, kind: current.kind, createdAt, dueDate })
      if (beforeAt) await assertPeriodsOpen(tx, beforeAt, beforeAt)
      if (afterAt && afterAt.getTime() !== beforeAt?.getTime()) await assertPeriodsOpen(tx, afterAt, afterAt)
      const next = {
        amount,
        method,
        dueDate,
        note: body.note !== undefined ? body.note : current.note,
        createdAt,
      }
      const [updated] = await tx
        .update(packagePayments)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(packagePayments.id, current.id))
        .returning()
      if (paidAfter !== pkg.paidAmount)
        await tx
          .update(patientPackages)
          .set({ paidAmount: paidAfter, updatedAt: new Date() })
          .where(eq(patientPackages.id, pkg.id))
      // ص6: ledger amend only when cashModuleConnect ON (OFF = master parity)
      {
        const { isCashModuleConnect } = await import("@/lib/cash-module-connect")
        if (isCashModuleConnect(tenantCfg?.config)) {
          const { amendPackagePaymentLedger } = await import("@/lib/cash-ledger-write")
          await amendPackagePaymentLedger(tx, {
            tenantId: session.tid,
            packagePaymentId: current.id,
            patientPackageId: pkg.id,
            businessDay: toDay,
            kind: current.kind === "refund" ? "refund" : "payment",
            method: next.method as "pos" | "cash" | "transfer" | "credit" | "cheque",
            amount: next.amount,
            dueDate: next.dueDate,
            note: next.note,
            createdBy: session.uid,
            voidReason: "package payment patched",
          })
        }
      }
      await logAudit(tx, session, {
        action: "update",
        entity: "package_payment",
        entityId: current.id,
        diff: {
          patientPackageId: pkg.id,
          before: { amount: current.amount, method: current.method, dueDate: current.dueDate, note: current.note },
          after: { amount: next.amount, method: next.method, dueDate: next.dueDate, note: next.note },
          ...(toDay !== fromDay ? { cashDay: { from: fromDay, to: toDay } } : {}),
          paidAmount: [pkg.paidAmount, paidAfter],
        },
      })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])

export const DELETE = withAuth<Params>(async (_request, { params, session }) => {
  const p = await params
  if (!ids(p)) return jsonError(400, "شناسه نامعتبر است")
  try {
    assertPaymentDeleteAllowed(session)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }

  try {
    await withTenant(session.tid, async (tx) => {
      await lockCashDay(tx, session.tid, await rowDay(tx, p.id, p.paymentId), true)
      const { payment: current, pkg } = await lockRow(tx, session, p.id, p.paymentId)
      if (current.kind !== "payment" || pkg.canceledAt) throw new HttpError(409, LOCKED_AMOUNT)
      if (pkg.paidAmount < current.amount)
        throw new HttpError(409, "جمعِ دریافتیِ این دوره با دفترش نمی‌خواند؛ با پشتیبانی هماهنگ کنید")
      // مثل PATCH: نقد روی createdAt، چک/نسیه روی dueDate (packageSettlementAt)
      for (const at of packagePaymentPeriodAts({
        method: current.method,
        kind: current.kind,
        createdAt: current.createdAt,
        dueDate: current.dueDate,
      })) {
        await assertPeriodsOpen(tx, at, at)
      }
      {
        const { isCashModuleConnect } = await import("@/lib/cash-module-connect")
        const [tenant] = await tx
          .select({ config: schema.tenants.config })
          .from(schema.tenants)
          .limit(1)
        if (isCashModuleConnect(tenant?.config)) {
          const { voidPackagePaymentLedger } = await import("@/lib/cash-ledger-write")
          await voidPackagePaymentLedger(tx, {
            tenantId: session.tid,
            packagePaymentId: current.id,
            voidedBy: session.uid,
            voidReason: "package payment deleted",
          })
        }
      }
      await tx.delete(packagePayments).where(eq(packagePayments.id, current.id))
      await tx
        .update(patientPackages)
        .set({ paidAmount: pkg.paidAmount - current.amount, updatedAt: new Date() })
        .where(eq(patientPackages.id, pkg.id))
      // ردیفِ کامل در حسابرسی می‌ماند — تنها ردِ پای ردیفِ حذف‌شده
      await logAudit(tx, session, { action: "delete", entity: "package_payment", entityId: current.id, diff: current })
    })
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
