/**
 * T-21 phase 2/3: when walletEnabledAt is ON, map ص2 deposit entry points to wallet.
 * Flag OFF callers keep using cash-deposit-write (unchanged).
 * prepaidAmount mirror is always 0 under wallet (money lives in ledger until apply).
 */
import { eq } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  assertMayDecideNoShow,
  depositDecisionRequestKey,
  depositHoldRequestKey,
  readDepositCustom,
  writeDepositCustom,
  type DepositDecisionOutcome,
  type DepositState,
} from "@/lib/cash-deposit"
import { appointmentBusinessDay, type PaymentMethodName } from "@/lib/cash-ledger"
import {
  clearWalletEarmarksOnCancel,
  sumEarmarkedTopupForAppointment,
  writeWalletEntry,
} from "@/lib/patient-wallet"
import { isHumanManager, type SessionPayload } from "@/lib/session"

const appts = schema.appointments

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

/**
 * Open hold baseline: max(earmarks, open custom amount).
 * After clear+partial raise, earmarks may be only the delta — custom keeps full hold.
 */
export function walletHoldBaseline(
  earmarked: number,
  previous: { phase: string; amount: number },
): number {
  const open =
    previous.phase === "held" || previous.phase === "pending_no_show"
      ? Math.max(0, previous.amount)
      : 0
  return Math.max(earmarked, open)
}

/** Wallet-path hold: topup + earmark; prepaid mirror cleared for visit math. */
export async function ensureWalletDepositHold(
  tx: Tx,
  input: {
    session: SessionPayload
    patientId: string
    appointmentId: string
    appointmentStartsAt: Date | string
    amount: number
    method: string
    custom: Record<string, unknown> | null
    status: string
    walletEnabled: true
    actorIsManager?: boolean
  },
): Promise<{ custom: Record<string, unknown>; prepaidAmount: number; created: boolean }> {
  if (!(input.amount > 0)) {
    throw new HttpError(400, "مبلغ بیعانه باید مثبت باشد")
  }
  const previous = readDepositCustom(input.custom)
  const earmarked = await sumEarmarkedTopupForAppointment(tx, input.appointmentId)
  const baseline = walletHoldBaseline(earmarked, previous)
  const delta = input.amount - baseline
  let created = false

  if (delta < 0 && !input.actorIsManager) {
    // Before method validation — secretary lower must be 409, not 400.
    throw new HttpError(
      409,
      "کاهش بیعانهٔ کیف پول فقط با لغو نوبت یا تصمیم مدیر انجام می‌شود",
    )
  }
  const method = methodOrThrow(input.method || previous.method)

  if (delta > 0) {
    const key =
      baseline === 0
        ? depositHoldRequestKey(input.session.tid, input.appointmentId)
        : depositHoldRequestKey(
            input.session.tid,
            `${input.appointmentId}:topup:${input.amount}`,
          )
    const written = await writeWalletEntry(tx, {
      tenantId: input.session.tid,
      patientId: input.patientId,
      kind: "topup",
      amount: delta,
      appointmentId: input.appointmentId,
      method,
      businessDay: appointmentBusinessDay(input.appointmentStartsAt),
      idempotencyKey: key,
      createdBy: input.session.uid,
      session: input.session,
      walletEnabled: true,
      reason: "بیعانه / شارژ کیف پول",
    })
    created = written.created
  } else if (delta < 0) {
    const surplus = -delta
    const written = await writeWalletEntry(tx, {
      tenantId: input.session.tid,
      patientId: input.patientId,
      kind: "refund",
      amount: surplus,
      appointmentId: input.appointmentId,
      method,
      businessDay: appointmentBusinessDay(input.appointmentStartsAt),
      reason: "کاهش بیعانهٔ کیف پول",
      idempotencyKey: depositHoldRequestKey(
        input.session.tid,
        `${input.appointmentId}:lower:${input.amount}`,
      ),
      createdBy: input.session.uid,
      session: input.session,
      walletEnabled: true,
    })
    created = written.created
    await clearWalletEarmarksOnCancel(tx, {
      appointmentId: input.appointmentId,
      walletEnabled: true,
    })
  }

  const phase = input.status === "no_show" ? "pending_no_show" : "held"
  const state: DepositState = {
    phase,
    amount: input.amount,
    method,
    paymentId: previous.paymentId ?? null,
    decision: previous.decision ?? null,
  }
  return {
    custom: writeDepositCustom(input.custom, state),
    prepaidAmount: 0,
    created,
  }
}

export async function walletDepositOnCancel(
  tx: Tx,
  input: {
    appointmentId: string
    custom: Record<string, unknown> | null
    walletEnabled: true
  },
): Promise<{ custom: Record<string, unknown>; prepaidAmount: number }> {
  await clearWalletEarmarksOnCancel(tx, {
    appointmentId: input.appointmentId,
    walletEnabled: true,
  })
  return {
    custom: writeDepositCustom(input.custom, null),
    prepaidAmount: 0,
  }
}

export async function applyWalletDepositDecision(
  tx: Tx,
  input: {
    session: SessionPayload
    patientId: string
    appointmentId: string
    appointmentStartsAt: Date | string
    custom: Record<string, unknown> | null
    outcome: DepositDecisionOutcome
    amount?: number
    reason: string
    walletEnabled: true
  },
): Promise<{ custom: Record<string, unknown>; prepaidAmount: number; created: boolean }> {
  const previous = readDepositCustom(input.custom)
  assertMayDecideNoShow({
    previous,
    actorIsManager: isHumanManager(input.session),
    outcome: input.outcome,
    amount: input.amount,
    reason: input.reason,
  })
  // Idempotent retry: same outcome already applied
  if (previous.decision?.outcome === input.outcome) {
    return { custom: input.custom ?? {}, prepaidAmount: 0, created: false }
  }

  const earmarked = await sumEarmarkedTopupForAppointment(tx, input.appointmentId)
  const heldAmount = walletHoldBaseline(earmarked, previous)
  const method = methodOrThrow(previous.method ?? "cash")
  const decision = {
    outcome: input.outcome,
    amount: input.outcome === "partial_refund" ? input.amount : undefined,
    reason: input.reason.trim(),
    by: input.session.uid ?? "manager",
    at: new Date().toISOString(),
  }

  if (input.outcome === "retain") {
    if (heldAmount > 0) {
      // Overdraft guard lives in writeWalletEntry (wallet_insufficient).
      await writeWalletEntry(tx, {
        tenantId: input.session.tid,
        patientId: input.patientId,
        kind: "forfeit",
        amount: heldAmount,
        appointmentId: input.appointmentId,
        reason: input.reason,
        idempotencyKey: depositDecisionRequestKey(
          input.session.tid,
          input.appointmentId,
          "retain",
        ),
        createdBy: input.session.uid,
        session: input.session,
        walletEnabled: true,
      })
    }
    await clearWalletEarmarksOnCancel(tx, {
      appointmentId: input.appointmentId,
      walletEnabled: true,
    })
    const state: DepositState = {
      phase: "retained",
      amount: heldAmount,
      method,
      paymentId: null,
      decision,
    }
    await logAudit(tx, input.session, {
      action: "update",
      entity: "appointment",
      entityId: input.appointmentId,
      diff: { depositDecision: decision, via: "wallet" },
    })
    return { custom: writeDepositCustom(input.custom, state), prepaidAmount: 0, created: true }
  }

  const refundAmount =
    input.outcome === "partial_refund" ? (input.amount as number) : heldAmount
  if (!(refundAmount > 0) || refundAmount > heldAmount) {
    throw new HttpError(400, "مبلغ عودت نامعتبر است")
  }

  const written = await writeWalletEntry(tx, {
    tenantId: input.session.tid,
    patientId: input.patientId,
    kind: "refund",
    amount: refundAmount,
    appointmentId: input.appointmentId,
    method,
    businessDay: appointmentBusinessDay(input.appointmentStartsAt),
    reason: input.reason,
    idempotencyKey: depositDecisionRequestKey(
      input.session.tid,
      input.appointmentId,
      input.outcome,
    ),
    createdBy: input.session.uid,
    session: input.session,
    walletEnabled: true,
  })

  await clearWalletEarmarksOnCancel(tx, {
    appointmentId: input.appointmentId,
    walletEnabled: true,
  })

  const remainder = heldAmount - refundAmount
  const state: DepositState = {
    phase: remainder > 0 ? "held" : "refunded",
    amount: remainder > 0 ? remainder : heldAmount,
    method,
    paymentId: null,
    decision,
  }
  return {
    custom: writeDepositCustom(input.custom, state),
    prepaidAmount: 0,
    created: written.created,
  }
}

/** Mark no-show pending while keeping earmark (manager decides later). */
export function markWalletDepositPendingNoShow(
  custom: Record<string, unknown> | null,
  amount: number,
): Record<string, unknown> {
  const previous = readDepositCustom(custom)
  if (amount <= 0 && previous.amount <= 0) return custom ?? {}
  const state: DepositState = {
    phase: "pending_no_show",
    amount: amount > 0 ? amount : previous.amount,
    method: previous.method ?? null,
    paymentId: null,
    decision: null,
  }
  return writeDepositCustom(custom, state)
}

export async function setAppointmentPrepaidMirror(
  tx: Tx,
  appointmentId: string,
  prepaidAmount: number,
  custom: Record<string, unknown>,
) {
  await tx
    .update(appts)
    .set({ prepaidAmount, custom, updatedAt: new Date() })
    .where(eq(appts.id, appointmentId))
}
