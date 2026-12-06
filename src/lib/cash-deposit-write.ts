/**
 * ص2 deposit write path — payment-rail hold, cancel refund, manager decision.
 * Cutover stays OFF; dual-write ledger always.
 */
import { createHash } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  assertMayDecideNoShow,
  assertMayRecordDeposit,
  assertSecretaryCannotFinalizePending,
  depositHoldRequestKey,
  depositPaymentReference,
  depositRefundReference,
  depositRefundRequestKey,
  depositDecisionRequestKey,
  isDepositPaymentReference,
  phaseAfterStatus,
  readDepositCustom,
  writeDepositCustom,
  type DepositDecisionOutcome,
  type DepositState,
} from "@/lib/cash-deposit"
import {
  assertDeskLateCashDay,
  cashDayInstant,
  isCashDayClosed,
  lockCashDay,
} from "@/lib/cash-day"
import { appointmentBusinessDay, type PaymentMethodName } from "@/lib/cash-ledger"
import { dualWritePaymentLedger, voidLedgerBySource } from "@/lib/cash-ledger-write"
import { tehranIsoDate } from "@/lib/date"
import type { SessionPayload } from "@/lib/session"
import { isHumanManager } from "@/lib/session"

const payments = schema.payments

function methodOrThrow(method: string | null | undefined): PaymentMethodName {
  if (
    method === "pos" ||
    method === "cash" ||
    method === "transfer" ||
    method === "credit" ||
    method === "cheque"
  ) {
    return method
  }
  throw new HttpError(400, "روش پرداخت بیعانه نامعتبر است")
}

async function gateDepositBusinessDay(
  tx: Tx,
  session: SessionPayload,
  businessDay: string,
  lateReason: string | null | undefined,
) {
  const today = tehranIsoDate(new Date())
  const manager = isHumanManager(session)
  assertDeskLateCashDay({
    cashDay: businessDay,
    today,
    manager,
    lateReason: lateReason ?? null,
  })
  await lockCashDay(tx, session.tid, businessDay, true)
  if (!manager && (await isCashDayClosed(tx, businessDay))) {
    throw new HttpError(409, "صندوق این روز بسته شده است؛ اول «بازکردن صندوق» را بزنید")
  }
}

async function findDepositPayment(tx: Tx, appointmentId: string) {
  const ref = depositPaymentReference(appointmentId)
  const [row] = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.appointmentId, appointmentId),
        eq(payments.kind, "payment"),
        eq(payments.reference, ref),
      ),
    )
    .limit(1)
  return row ?? null
}

async function findDepositRefund(tx: Tx, appointmentId: string) {
  const ref = depositRefundReference(appointmentId)
  const [row] = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.appointmentId, appointmentId),
        eq(payments.kind, "refund"),
        eq(payments.reference, ref),
      ),
    )
    .limit(1)
  return row ?? null
}

/**
 * Ensure a payment-rail deposit hold exists for amount/method.
 * prepaidAmount stays as mirror for visitTotals; till counts the payment
 * (callers must exclude deposit payments from prepaidForTill double-count).
 */
export async function ensureDepositHold(
  tx: Tx,
  input: {
    session: SessionPayload
    appointmentId: string
    appointmentStartsAt: Date | string
    amount: number
    method: string
    custom: Record<string, unknown> | null
    lateReason?: string | null
    status: string
  },
): Promise<{ paymentId: string; custom: Record<string, unknown>; created: boolean }> {
  const previous = readDepositCustom(input.custom)
  assertMayRecordDeposit({ amount: input.amount, method: input.method, previous })
  const method = methodOrThrow(input.method)
  const businessDay = appointmentBusinessDay(input.appointmentStartsAt)
  await gateDepositBusinessDay(tx, input.session, businessDay, input.lateReason)

  const existing = await findDepositPayment(tx, input.appointmentId)
  const today = tehranIsoDate(new Date())
  const requestKey = depositHoldRequestKey(input.session.tid, input.appointmentId)
  const requestHash = createHash("sha256")
    .update(JSON.stringify({ appointmentId: input.appointmentId, amount: input.amount, method }))
    .digest("hex")

  let paymentId: string
  let created = false
  if (existing) {
    paymentId = existing.id
    if (existing.amount !== input.amount || existing.method !== method) {
      await tx
        .update(payments)
        .set({
          amount: input.amount,
          method,
          updatedAt: new Date(),
          ...(businessDay < today ? { createdAt: cashDayInstant(businessDay) } : {}),
        })
        .where(eq(payments.id, existing.id))
      await dualWritePaymentLedger(tx, {
        tenantId: input.session.tid,
        paymentId: existing.id,
        appointmentId: input.appointmentId,
        appointmentStartsAt: input.appointmentStartsAt,
        kind: "payment",
        method,
        amount: input.amount,
        reference: depositPaymentReference(input.appointmentId),
        note: "بیعانه",
        createdBy: input.session.uid,
        businessDay,
      })
    }
  } else {
    // Idempotent via request_key
    const [byKey] = await tx
      .select()
      .from(payments)
      .where(eq(payments.requestKey, requestKey))
      .limit(1)
    if (byKey) {
      paymentId = byKey.id
    } else {
      const [createdRow] = await tx
        .insert(payments)
        .values({
          tenantId: input.session.tid,
          appointmentId: input.appointmentId,
          kind: "payment",
          method,
          amount: input.amount,
          reference: depositPaymentReference(input.appointmentId),
          note: "بیعانه",
          requestKey,
          requestHash,
          createdBy: input.session.uid,
          ...(businessDay < today ? { createdAt: cashDayInstant(businessDay) } : {}),
        })
        .returning()
      paymentId = createdRow!.id
      created = true
      await dualWritePaymentLedger(tx, {
        tenantId: input.session.tid,
        paymentId,
        appointmentId: input.appointmentId,
        appointmentStartsAt: input.appointmentStartsAt,
        kind: "payment",
        method,
        amount: input.amount,
        requestKey,
        requestHash,
        reference: depositPaymentReference(input.appointmentId),
        note: "بیعانه",
        createdBy: input.session.uid,
        businessDay,
      })
      await logAudit(tx, input.session, {
        action: "create",
        entity: "payment",
        entityId: paymentId,
        diff: {
          deposit: true,
          amount: input.amount,
          method,
          cashDay: businessDay,
        },
      })
    }
  }

  const phase = input.status === "no_show" ? "pending_no_show" : "held"
  const state: DepositState = {
    phase,
    amount: input.amount,
    method,
    paymentId,
    decision: previous.decision ?? null,
  }
  return { paymentId, custom: writeDepositCustom(input.custom, state), created }
}

/** Cancel ⇒ one payment-rail refund; void prepaid ledger hold; clear prepaid mirror. */
export async function refundDepositOnCancel(
  tx: Tx,
  input: {
    session: SessionPayload
    appointmentId: string
    appointmentStartsAt: Date | string
    custom: Record<string, unknown> | null
    prepaidAmount: number
    depositMethod?: string | null
  },
): Promise<{
  refundId: string | null
  prepaidAmount: number
  custom: Record<string, unknown>
  created: boolean
}> {
  const previous = readDepositCustom(input.custom)
  const hold = await findDepositPayment(tx, input.appointmentId)
  const amount = hold?.amount ?? previous.amount ?? input.prepaidAmount
  if (amount <= 0) {
    await voidLedgerBySource(tx, {
      tenantId: input.session.tid,
      source: "prepaid",
      sourceId: input.appointmentId,
      voidedBy: input.session.uid,
      voidReason: "appointment canceled",
    })
    return {
      refundId: null,
      prepaidAmount: 0,
      custom: writeDepositCustom(input.custom, null),
      created: false,
    }
  }

  const existingRefund = await findDepositRefund(tx, input.appointmentId)
  const businessDay = appointmentBusinessDay(input.appointmentStartsAt)
  const method = methodOrThrow(
    (hold?.method as string | null) ?? input.depositMethod ?? previous.method ?? "cash",
  )
  const requestKey = depositRefundRequestKey(input.session.tid, input.appointmentId)
  const requestHash = createHash("sha256")
    .update(JSON.stringify({ appointmentId: input.appointmentId, kind: "deposit_refund", amount }))
    .digest("hex")

  let refundId: string
  let created = false
  if (existingRefund) {
    refundId = existingRefund.id
  } else {
    const [byKey] = await tx.select().from(payments).where(eq(payments.requestKey, requestKey)).limit(1)
    if (byKey) {
      refundId = byKey.id
    } else {
      // Order (D2): insert payments refund + ledger via dualWrite (voids prepaid source),
      // then ensure hold prepaid ledger is void — dualWrite already voids prepaid.
      const [refund] = await tx
        .insert(payments)
        .values({
          tenantId: input.session.tid,
          appointmentId: input.appointmentId,
          kind: "refund",
          method,
          amount,
          reference: depositRefundReference(input.appointmentId),
          note: "استرداد بیعانه — لغو نوبت",
          requestKey,
          requestHash,
          createdBy: input.session.uid,
          createdAt: cashDayInstant(businessDay),
        })
        .returning()
      refundId = refund!.id
      created = true
      await dualWritePaymentLedger(tx, {
        tenantId: input.session.tid,
        paymentId: refundId,
        appointmentId: input.appointmentId,
        appointmentStartsAt: input.appointmentStartsAt,
        kind: "refund",
        method,
        amount,
        requestKey,
        requestHash,
        reference: depositRefundReference(input.appointmentId),
        note: "استرداد بیعانه — لغو نوبت",
        createdBy: input.session.uid,
        businessDay,
      })
      await logAudit(tx, input.session, {
        action: "create",
        entity: "payment",
        entityId: refundId,
        diff: {
          depositRefund: true,
          reason: "canceled",
          amount,
          cashDay: businessDay,
          recordedAt: new Date().toISOString(),
        },
      })
    }
  }

  // Extra safety: never leave active prepaid ledger after cancel refund
  await voidLedgerBySource(tx, {
    tenantId: input.session.tid,
    source: "prepaid",
    sourceId: input.appointmentId,
    voidedBy: input.session.uid,
    voidReason: "appointment canceled — deposit refunded",
  })

  const state: DepositState = {
    phase: "refunded",
    amount,
    method,
    paymentId: hold?.id ?? previous.paymentId ?? null,
    decision: previous.decision ?? null,
  }
  return {
    refundId,
    prepaidAmount: 0,
    custom: writeDepositCustom(input.custom, state),
    created,
  }
}

export async function markDepositPendingNoShow(
  tx: Tx,
  input: {
    custom: Record<string, unknown> | null
    prepaidAmount: number
    appointmentId: string
  },
): Promise<Record<string, unknown>> {
  const previous = readDepositCustom(input.custom)
  const hold = await findDepositPayment(tx, input.appointmentId)
  const amount = hold?.amount ?? previous.amount ?? input.prepaidAmount
  if (amount <= 0) return input.custom ?? {}
  const state: DepositState = {
    phase: "pending_no_show",
    amount,
    method: (hold?.method as string | null) ?? previous.method ?? null,
    paymentId: hold?.id ?? previous.paymentId ?? null,
    decision: null,
  }
  return writeDepositCustom(input.custom, state)
}

export async function applyDepositDecision(
  tx: Tx,
  input: {
    session: SessionPayload
    appointmentId: string
    appointmentStartsAt: Date | string
    custom: Record<string, unknown> | null
    prepaidAmount: number
    outcome: DepositDecisionOutcome
    amount?: number
    reason: string
  },
): Promise<{
  custom: Record<string, unknown>
  prepaidAmount: number
  refundId: string | null
  created: boolean
}> {
  const previous = readDepositCustom(input.custom)
  assertMayDecideNoShow({
    previous,
    actorIsManager: isHumanManager(input.session),
    outcome: input.outcome,
    amount: input.amount,
    reason: input.reason,
  })

  // Idempotent: same decision already applied
  if (previous.decision?.outcome === input.outcome) {
    const existing = await findDepositRefund(tx, input.appointmentId)
    return {
      custom: input.custom ?? {},
      prepaidAmount: input.outcome === "retain" ? input.prepaidAmount : 0,
      refundId: existing?.id ?? null,
      created: false,
    }
  }

  const hold = await findDepositPayment(tx, input.appointmentId)
  const heldAmount = hold?.amount ?? previous.amount
  const method = methodOrThrow(
    (hold?.method as string | null) ?? previous.method ?? "cash",
  )
  const businessDay = appointmentBusinessDay(input.appointmentStartsAt)
  const decision = {
    outcome: input.outcome,
    amount: input.outcome === "partial_refund" ? input.amount : undefined,
    reason: input.reason.trim(),
    by: input.session.uid ?? "manager",
    at: new Date().toISOString(),
  }

  if (input.outcome === "retain") {
    const state: DepositState = {
      phase: "retained",
      amount: heldAmount,
      method,
      paymentId: hold?.id ?? previous.paymentId ?? null,
      decision,
    }
    await logAudit(tx, input.session, {
      action: "update",
      entity: "appointment",
      entityId: input.appointmentId,
      diff: { depositDecision: decision },
    })
    return {
      custom: writeDepositCustom(input.custom, state),
      prepaidAmount: input.prepaidAmount > 0 ? input.prepaidAmount : heldAmount,
      refundId: null,
      created: false,
    }
  }

  const refundAmount =
    input.outcome === "partial_refund" ? (input.amount as number) : heldAmount
  const requestKey = depositDecisionRequestKey(
    input.session.tid,
    input.appointmentId,
    input.outcome,
  )
  const requestHash = createHash("sha256")
    .update(JSON.stringify({ appointmentId: input.appointmentId, decision }))
    .digest("hex")

  const existingRefund = await findDepositRefund(tx, input.appointmentId)
  let refundId: string
  let created = false
  if (existingRefund) {
    refundId = existingRefund.id
  } else {
    const [byKey] = await tx.select().from(payments).where(eq(payments.requestKey, requestKey)).limit(1)
    if (byKey) {
      refundId = byKey.id
    } else {
      const [refund] = await tx
        .insert(payments)
        .values({
          tenantId: input.session.tid,
          appointmentId: input.appointmentId,
          kind: "refund",
          method,
          amount: refundAmount,
          reference: depositRefundReference(input.appointmentId),
          note: `استرداد بیعانه — غیبت (${input.outcome})`,
          requestKey,
          requestHash,
          createdBy: input.session.uid,
          createdAt: cashDayInstant(businessDay),
        })
        .returning()
      refundId = refund!.id
      created = true
      await dualWritePaymentLedger(tx, {
        tenantId: input.session.tid,
        paymentId: refundId,
        appointmentId: input.appointmentId,
        appointmentStartsAt: input.appointmentStartsAt,
        kind: "refund",
        method,
        amount: refundAmount,
        requestKey,
        requestHash,
        reference: depositRefundReference(input.appointmentId),
        note: `استرداد بیعانه — غیبت (${input.outcome})`,
        createdBy: input.session.uid,
        businessDay,
      })
      await logAudit(tx, input.session, {
        action: "create",
        entity: "payment",
        entityId: refundId,
        diff: { depositDecision: decision, cashDay: businessDay },
      })
    }
  }

  await voidLedgerBySource(tx, {
    tenantId: input.session.tid,
    source: "prepaid",
    sourceId: input.appointmentId,
    voidedBy: input.session.uid,
    voidReason: "no-show deposit refunded",
  })

  const remainder =
    input.outcome === "partial_refund" ? heldAmount - refundAmount : 0
  const state: DepositState = {
    phase: remainder > 0 ? "held" : "refunded",
    amount: remainder > 0 ? remainder : heldAmount,
    method,
    paymentId: hold?.id ?? previous.paymentId ?? null,
    decision,
  }
  return {
    custom: writeDepositCustom(input.custom, state),
    prepaidAmount: remainder,
    refundId,
    created,
  }
}

export function guardPrepaidChangeForDeposit(input: {
  custom: unknown
  nextPrepaid: number
  prevPrepaid: number
  actorIsManager: boolean
  depositMethod?: string | null
}): void {
  const previous = readDepositCustom(input.custom)
  assertSecretaryCannotFinalizePending({
    previous,
    nextPrepaidAmount: input.nextPrepaid,
    actorIsManager: input.actorIsManager,
  })
  if (input.nextPrepaid > 0 && input.nextPrepaid !== input.prevPrepaid) {
    // Method required when increasing / setting deposit via prepaid field
    if (!input.depositMethod && previous.phase === "none") {
      // allow if ensureDepositHold will be called with method from body
    }
  }
}

export { phaseAfterStatus, readDepositCustom, isDepositPaymentReference }

/** prepaidForTill helper: skip bare prepaid when deposit payment covers the hold. */
export function prepaidAmountForTillRow(input: {
  status: string
  prepaidAmount: number
  hasDepositPayment: boolean
}): number {
  if (input.status === "canceled") return 0
  if (input.hasDepositPayment) return 0
  return input.prepaidAmount
}
