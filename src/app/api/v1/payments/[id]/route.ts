// ویرایش و حذفِ یک ردیفِ صندوق — مدیرِ انسانی؛ منشی فقط با پرچم
// `cashSecretaryAmountEdit` روی امروزِ باز (فقط مبلغ ردیف payment، بدون حذف).
//
// ۲۰۲۶-۱۰-۱۰: جابه‌جاییِ روزِ صندوق. ۲۰۲۶-۱۰-۱۱ (تصمیم مالک): مبلغ، روش، سررسید و
// توضیح هم عوض می‌شوند و ردیف حذف می‌شود. نوعِ ردیف ثابت است. هر تغییر با «قبل/بعد»
// در حسابرسی می‌ماند. مبلغ و حذف ورودیِ تسویه‌اند (`deskReductions`)، پس روی نوبتِ
// دورهٔ بسته ممنوع‌اند؛ روز و روش نه.
import { and, eq, isNull, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant, type Tx } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { paymentDayPatchSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"
import { isHumanManager, type SessionPayload } from "@/lib/session"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"
import { cashDayInstant, lockCashDay } from "@/lib/cash-day"
import { tehranIsoDate } from "@/lib/date"
import { isDeferredMethod } from "@/lib/visit-types"
import {
  assertPaymentDeleteAllowed,
  assertPaymentPatchAllowed,
  assertSecretaryAmountOnlyPatch,
  MANAGER_ONLY,
  paymentEditActorGate,
} from "@/lib/payment-edit-auth"
import { isDepositRailReference } from "@/lib/cash-deposit-refs"
import { reconcileWalletForPaymentAmountEdit } from "@/lib/payment-edit-wallet"

const payments = schema.payments
const tenants = schema.tenants

/** روزِ صندوقِ ردیف بدون قفل — فقط برای گرفتنِ قفلِ روز پیش از قفلِ ردیف */
async function rowDay(tx: Tx, id: string): Promise<string> {
  const [row] = await tx.select({ at: payments.createdAt }).from(payments).where(eq(payments.id, id)).limit(1)
  if (!row) throw new HttpError(404, "پرداخت پیدا نشد")
  return tehranIsoDate(row.at)
}

/** ردیف با قفل، داخل دامنهٔ مالکیتِ بیمار؛ نوبتش هم قفل می‌شود تا سقفِ استرداد اتمیک بماند */
async function lockRow(tx: Tx, session: SessionPayload, id: string) {
  // اول ردیفِ نوبت، بعد ردیفِ پرداخت — همان ترتیبِ `PATCH /appointments/:id {movePayments}`،
  // وگرنه جابه‌جاییِ نوبت و ویرایشِ هم‌زمانِ پرداختش بن‌بست می‌ساختند
  await tx
    .select({ id: schema.appointments.id })
    .from(schema.appointments)
    .where(eq(schema.appointments.id, sql`(select ${payments.appointmentId} from ${payments} where ${payments.id} = ${id})`))
    .for("update")
  const [row] = await tx
    .select()
    .from(payments)
    .innerJoin(schema.appointments, eq(schema.appointments.id, payments.appointmentId))
    .innerJoin(schema.patients, eq(schema.patients.id, schema.appointments.patientId))
    .where(and(eq(payments.id, id), ownerWriteScope(session, schema.patients.originLineId)))
    .limit(1)
    .for("update", { of: [payments, schema.appointments] })
  if (!row) throw new HttpError(404, "پرداخت پیدا نشد")
  return {
    payment: row.payments,
    prepaid: row.appointments.prepaidAmount,
    patientId: row.patients.id,
  }
}

/**
 * بعد از تغییر، استردادِ نوبت نباید از پولِ گرفته‌شده بیشتر شود — همان معادلهٔ
 * `visitTotals` و گاردِ `POST /payments`.
 */
async function assertRefundsCovered(tx: Tx, appointmentId: string, prepaid: number) {
  const rows = await tx
    .select({ kind: payments.kind, amount: payments.amount })
    .from(payments)
    .where(eq(payments.appointmentId, appointmentId))
  const recs = await tx
    .select({ paidAmount: schema.serviceRecords.paidAmount })
    .from(schema.serviceRecords)
    .where(and(eq(schema.serviceRecords.appointmentId, appointmentId), isNull(schema.serviceRecords.patientPackageId)))
  const taken =
    prepaid +
    recs.reduce((s, r) => s + r.paidAmount, 0) +
    rows.filter((r) => r.kind === "payment").reduce((s, r) => s + r.amount, 0)
  const refunded = rows.filter((r) => r.kind === "refund").reduce((s, r) => s + r.amount, 0)
  if (refunded > taken) throw new HttpError(409, "با این تغییر استردادِ این نوبت از پولِ گرفته‌شده بیشتر می‌شود")
}

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  // Flag OFF: secretary matches master (403 before body/id nuance), via config peek.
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
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = paymentDayPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  const today = tehranIsoDate(new Date())
  if (body.cashDay && body.cashDay > today) return jsonError(400, "روز صندوق نمی‌تواند در آینده باشد")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      // قفلِ روزِ صندوق **پیش از** قفلِ ردیف و پیش از چکِ بسته بودن — وگرنه با
      // بستنِ هم‌زمان روز بن‌بست یا ثبت روی روز بسته پیش می‌آید.
      const fromDay = await rowDay(tx, id)
      const toDay = body.cashDay ?? fromDay
      for (const d of [...new Set([fromDay, toDay])].sort()) await lockCashDay(tx, session.tid, d, true)
      const gate = await assertPaymentPatchAllowed(tx, {
        session,
        config: tenant?.config,
        paymentDay: fromDay,
        today,
        bodyCashDay: body.cashDay,
      })
      const { payment: current, prepaid, patientId } = await lockRow(tx, session, id)
      if (tehranIsoDate(current.createdAt) !== fromDay) throw new HttpError(409, "این ردیف همین حالا تغییر کرد؛ دوباره امتحان کنید")
      assertSecretaryAmountOnlyPatch({ gate, kind: current.kind, body })

      // تخفیف روش ندارد؛ پرداخت و استرداد روش دارند (آینهٔ قیدِ DB)
      if (current.kind === "discount" && body.method) throw new HttpError(400, "تخفیف روش پرداخت ندارد")
      const method = current.kind === "discount" ? null : (body.method ?? current.method)
      // سررسید فقط و حتماً برای چک و نسیه؛ با رفتن به روشِ نقدی پاک می‌شود
      const deferred = isDeferredMethod(method)
      const dueDate = deferred ? (body.dueDate !== undefined ? body.dueDate : current.dueDate) : null
      if (deferred && !dueDate) throw new HttpError(400, "چک و نسیه سررسید می‌خواهند")
      const next = {
        amount: body.amount ?? current.amount,
        method,
        dueDate,
        // Non-deferred normally clears cheque/credit refs; keep ص2 deposit rail refs.
        reference: deferred
          ? body.reference !== undefined
            ? body.reference
            : current.reference
          : isDepositRailReference(current.reference)
            ? current.reference
            : null,
        note: body.note !== undefined ? body.note : current.note,
        createdAt:
          toDay === fromDay ? current.createdAt : toDay === today ? new Date() : cashDayInstant(toDay),
      }
      if (next.amount !== current.amount) {
        await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.appointmentId, current.appointmentId))
      }
      const [updated] = await tx
        .update(payments)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(payments.id, id))
        .returning()
      {
        const { restampLedgerBusinessDayByPaymentSource } = await import("@/lib/cash-ledger")
        const { insertLedgerEntry, backfillKeyFor, voidLedgerBySource } = await import("@/lib/cash-ledger")
        // Keep ledger in sync: restamp day; update amount/method via void+reinsert if money fields change
        await restampLedgerBusinessDayByPaymentSource(tx, {
          tenantId: session.tid,
          paymentId: id,
          businessDay: toDay,
        })
        if (
          next.amount !== current.amount ||
          next.method !== current.method ||
          next.dueDate !== current.dueDate ||
          next.note !== current.note
        ) {
          await voidLedgerBySource(tx, {
            tenantId: session.tid,
            source: "payments",
            sourceId: id,
            voidedBy: session.uid,
            voidReason: "payment patched",
          })
          const [appt] = await tx
            .select({ startsAt: schema.appointments.startsAt })
            .from(schema.appointments)
            .where(eq(schema.appointments.id, current.appointmentId))
            .limit(1)
          if (appt) {
            await insertLedgerEntry(tx, {
              tenantId: session.tid,
              businessDay: toDay,
              kind: current.kind as "payment" | "discount" | "refund",
              method: next.method as "pos" | "cash" | "transfer" | "credit" | "cheque" | null,
              amount: next.amount,
              appointmentId: current.appointmentId,
              source: "payments",
              sourceId: id,
              backfillKey: backfillKeyFor("payments", id),
              dueDate: next.dueDate,
              reference: next.reference,
              note: next.note,
              createdBy: session.uid,
            })
          }
        }
      }
      await reconcileWalletForPaymentAmountEdit(tx, {
        tenantId: session.tid,
        config: tenant?.config,
        paymentId: id,
        appointmentId: current.appointmentId,
        patientId,
        reference: current.reference,
        oldAmount: current.amount,
        newAmount: next.amount,
        sequenceToken: current.updatedAt.toISOString(),
        session,
      })
      await assertRefundsCovered(tx, current.appointmentId, prepaid)
      await logAudit(tx, session, {
        action: "update",
        entity: "payment",
        entityId: id,
        diff: {
          before: {
            amount: current.amount,
            method: current.method,
            dueDate: current.dueDate,
            reference: current.reference,
            note: current.note,
          },
          after: { amount: next.amount, method: next.method, dueDate: next.dueDate, reference: next.reference, note: next.note },
          ...(toDay !== fromDay ? { cashDay: { from: fromDay, to: toDay } } : {}),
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

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  try {
    assertPaymentDeleteAllowed(session)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }

  try {
    await withTenant(session.tid, async (tx) => {
      await lockCashDay(tx, session.tid, await rowDay(tx, id), true)
      const { payment: current, prepaid } = await lockRow(tx, session, id)
      await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.appointmentId, current.appointmentId))
            {
        const { voidLedgerBySource } = await import("@/lib/cash-ledger")
        await voidLedgerBySource(tx, {
          tenantId: session.tid,
          source: "payments",
          sourceId: id,
          voidedBy: session.uid,
          voidReason: "payment deleted",
        })
      }
      await tx.delete(payments).where(eq(payments.id, id))
      await assertRefundsCovered(tx, current.appointmentId, prepaid)
      // ردیفِ کامل در حسابرسی می‌ماند — تنها ردِ پای ردیفِ حذف‌شده
      await logAudit(tx, session, { action: "delete", entity: "payment", entityId: id, diff: current })
    })
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
