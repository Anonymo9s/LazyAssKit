/**
 * ص2 deposit (بیعانه) domain model — phases and transition rules.
 * Invalid combinations stay out of the write path (model-the-domain).
 * Reference helpers live in `cash-deposit-refs.ts` (client-safe).
 */
import { createHash } from "node:crypto"
import { HttpError } from "@/lib/api-utils"
import {
  DEPOSIT_REF_PREFIX,
  DEPOSIT_REFUND_REF_PREFIX,
  depositPaymentReference,
  depositRefundReference,
  isDepositPaymentReference,
  isDepositRailReference,
  isDepositRefundReference,
} from "@/lib/cash-deposit-refs"

export type DepositPhase = "none" | "held" | "pending_no_show" | "refunded" | "retained"

export type DepositDecisionOutcome = "refund" | "retain" | "partial_refund"

export type DepositDecision = {
  outcome: DepositDecisionOutcome
  amount?: number
  reason: string
  by: string
  at: string
}

export type DepositState = {
  phase: DepositPhase
  amount: number
  method?: string | null
  paymentId?: string | null
  decision?: DepositDecision | null
}

export {
  DEPOSIT_REF_PREFIX,
  DEPOSIT_REFUND_REF_PREFIX,
  depositPaymentReference,
  depositRefundReference,
  isDepositPaymentReference,
  isDepositRailReference,
  isDepositRefundReference,
}

/** Deterministic UUID for payments.request_key / Idempotency (D6). */
export function depositDeterministicUuid(seed: string): string {
  const h = createHash("sha256").update(seed).digest()
  const bytes = Buffer.from(h.subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function depositHoldRequestKey(tenantId: string, appointmentId: string): string {
  return depositDeterministicUuid(`deposit-hold:${tenantId}:${appointmentId}`)
}

export function depositRefundRequestKey(tenantId: string, appointmentId: string): string {
  return depositDeterministicUuid(`deposit-refund:${tenantId}:${appointmentId}`)
}

export function depositDecisionRequestKey(
  tenantId: string,
  appointmentId: string,
  outcome: DepositDecisionOutcome,
): string {
  return depositDeterministicUuid(`deposit-decision:${tenantId}:${appointmentId}:${outcome}`)
}

/** Read deposit state from appointment.custom (no schema migration). */
export function readDepositCustom(custom: unknown): DepositState {
  if (!custom || typeof custom !== "object") {
    return { phase: "none", amount: 0 }
  }
  const raw = (custom as Record<string, unknown>).deposit
  if (!raw || typeof raw !== "object") {
    return { phase: "none", amount: 0 }
  }
  const d = raw as Record<string, unknown>
  const phase = (
    d.phase === "held" ||
    d.phase === "pending_no_show" ||
    d.phase === "refunded" ||
    d.phase === "retained"
      ? d.phase
      : "none"
  ) as DepositPhase
  const amount = typeof d.amount === "number" && d.amount > 0 ? d.amount : 0
  const method = typeof d.method === "string" ? d.method : null
  const paymentId = typeof d.paymentId === "string" ? d.paymentId : null
  let decision: DepositDecision | null = null
  if (d.decision && typeof d.decision === "object") {
    const dec = d.decision as Record<string, unknown>
    if (
      (dec.outcome === "refund" || dec.outcome === "retain" || dec.outcome === "partial_refund") &&
      typeof dec.reason === "string" &&
      typeof dec.by === "string" &&
      typeof dec.at === "string"
    ) {
      decision = {
        outcome: dec.outcome,
        amount: typeof dec.amount === "number" ? dec.amount : undefined,
        reason: dec.reason,
        by: dec.by,
        at: dec.at,
      }
    }
  }
  return { phase: amount > 0 || phase !== "none" ? phase : "none", amount, method, paymentId, decision }
}

export function writeDepositCustom(
  custom: Record<string, unknown> | null | undefined,
  state: DepositState | null,
): Record<string, unknown> {
  const next = { ...(custom ?? {}) }
  const prevDeposit =
    custom && typeof custom === "object"
      ? ((custom as Record<string, unknown>).deposit as Record<string, unknown> | undefined)
      : undefined
  const prevMigrated =
    prevDeposit && typeof prevDeposit.walletMigratedAt === "string"
      ? prevDeposit.walletMigratedAt
      : null
  if (!state || state.phase === "none" || state.amount <= 0) {
    delete next.deposit
    return next
  }
  next.deposit = {
    phase: state.phase,
    amount: state.amount,
    method: state.method ?? null,
    paymentId: state.paymentId ?? null,
    decision: state.decision ?? null,
    ...(prevMigrated ? { walletMigratedAt: prevMigrated } : {}),
  }
  return next
}

export function phaseAfterStatus(
  current: DepositState,
  status: string,
): DepositPhase {
  if (current.phase === "none" || current.amount <= 0) return "none"
  if (current.phase === "refunded" || current.phase === "retained") return current.phase
  if (status === "canceled") return "refunded"
  if (status === "no_show") return "pending_no_show"
  if (current.phase === "pending_no_show" && status !== "no_show") {
    // Leaving no_show without decision — only allowed into live statuses; keep held
    return "held"
  }
  return current.phase === "pending_no_show" ? "pending_no_show" : "held"
}

/** Pure guards — throw HttpError for illegal transitions. */
export function assertMayRecordDeposit(input: {
  amount: number
  method: string | null | undefined
  previous: DepositState
}): void {
  if (input.amount <= 0) throw new HttpError(400, "مبلغ بیعانه باید مثبت باشد")
  if (!input.method) throw new HttpError(400, "روش پرداخت بیعانه الزامی است")
  if (input.previous.phase === "refunded") {
    throw new HttpError(409, "بیعانه این نوبت قبلاً مسترد شده است")
  }
  if (input.previous.phase === "retained") {
    throw new HttpError(409, "بیعانه این نوبت نگه داشته شده و قابل افزایش نیست")
  }
  if (input.previous.phase === "pending_no_show") {
    throw new HttpError(409, "بیعانه در انتظار تصمیم مدیر است")
  }
}

export function assertMayClearDeposit(input: {
  previous: DepositState
  actorIsManager: boolean
}): void {
  if (input.previous.phase === "pending_no_show" && !input.actorIsManager) {
    throw new HttpError(403, "پاک‌کردن بیعانهٔ غیبت فقط با تصمیم مدیر ممکن است")
  }
}

export function assertMayDecideNoShow(input: {
  previous: DepositState
  actorIsManager: boolean
  outcome: DepositDecisionOutcome
  amount?: number
  reason: string
}): void {
  if (!input.actorIsManager) {
    throw new HttpError(403, "تصمیم بیعانهٔ غیبت فقط با حساب مدیر انجام می‌شود")
  }
  if (!input.reason.trim()) {
    throw new HttpError(400, "دلیل تصمیم بیعانه الزامی است")
  }
  // Idempotent retry: same outcome after phase advanced (refunded/retained) is a no-op
  if (input.previous.decision?.outcome === input.outcome) {
    return
  }
  if (input.previous.decision && input.previous.decision.outcome !== input.outcome) {
    throw new HttpError(409, "برای این بیعانه قبلاً تصمیم گرفته شده است")
  }
  if (input.previous.phase !== "pending_no_show") {
    throw new HttpError(409, "این نوبت بیعانهٔ در انتظار تصمیم غیبت ندارد")
  }
  if (input.outcome === "partial_refund") {
    const a = input.amount ?? 0
    if (!(a > 0 && a <= input.previous.amount)) {
      throw new HttpError(400, "مبلغ عودت جزئی باید بین صفر و مبلغ بیعانه باشد")
    }
  }
}

export function assertSecretaryCannotFinalizePending(input: {
  previous: DepositState
  nextPrepaidAmount: number
  actorIsManager: boolean
}): void {
  if (input.actorIsManager) return
  if (input.previous.phase !== "pending_no_show") return
  if (input.nextPrepaidAmount < input.previous.amount || input.nextPrepaidAmount === 0) {
    throw new HttpError(403, "تغییر سرنوشت بیعانهٔ غیبت فقط با تصمیم مدیر ممکن است")
  }
}
