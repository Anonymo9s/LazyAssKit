/**
 * Who may PATCH/DELETE a till payment row (visit or package).
 * Manager: unchanged. Secretary: only with cashSecretaryAmountEdit ON,
 * today's Tehran day, day open under cash-day lock, amount-only on kind=payment.
 */
import { HttpError } from "@/lib/api-utils"
import { isCashDayClosed } from "@/lib/cash-day"
import { isCashSecretaryAmountEdit } from "@/lib/cash-secretary-amount-edit"
import { isHumanManager, type SessionPayload } from "@/lib/session"
import type { Tx } from "@/db"

export const MANAGER_ONLY = "ویرایش و حذف صندوق فقط با حساب مدیر انجام می‌شود"
export const SECRETARY_DAY =
  "منشی فقط مبلغ ردیف پرداخت امروزِ باز را می‌تواند ویرایش کند"
export const SECRETARY_AMOUNT_ONLY =
  "منشی فقط می‌تواند مبلغ ردیف پرداخت را عوض کند"

export type PaymentEditActorGate = {
  /** Human manager — full PATCH/DELETE */
  manager: boolean
  /** Secretary under feature flag — amount-only on today's open day */
  secretaryEdit: boolean
}

export function paymentEditActorGate(
  session: Pick<SessionPayload, "role" | "uid">,
  config: unknown,
): PaymentEditActorGate {
  if (isHumanManager(session)) return { manager: true, secretaryEdit: false }
  if (
    session.uid &&
    session.role === "secretary" &&
    isCashSecretaryAmountEdit(config)
  ) {
    return { manager: false, secretaryEdit: true }
  }
  return { manager: false, secretaryEdit: false }
}

/** DELETE stays manager-only even when the secretary edit flag is ON. */
export function assertPaymentDeleteAllowed(session: Pick<SessionPayload, "role" | "uid">): void {
  if (!isHumanManager(session)) throw new HttpError(403, MANAGER_ONLY)
}

/**
 * PATCH day/role gate. Caller MUST hold cash-day lock(s) before this so the
 * closed check cannot race a concurrent close.
 */
export async function assertPaymentPatchAllowed(
  tx: Tx,
  input: {
    session: Pick<SessionPayload, "role" | "uid">
    config: unknown
    paymentDay: string
    today: string
    bodyCashDay?: string
  },
): Promise<PaymentEditActorGate> {
  const gate = paymentEditActorGate(input.session, input.config)
  if (gate.manager) return gate
  if (!gate.secretaryEdit) throw new HttpError(403, MANAGER_ONLY)

  if (input.bodyCashDay !== undefined && input.bodyCashDay !== input.paymentDay) {
    throw new HttpError(403, SECRETARY_DAY)
  }
  if (input.paymentDay !== input.today) throw new HttpError(403, SECRETARY_DAY)
  if (await isCashDayClosed(tx, input.paymentDay)) throw new HttpError(403, SECRETARY_DAY)
  return gate
}

type SecretaryPatchBody = {
  amount?: number
  method?: unknown
  cashDay?: string
  dueDate?: unknown
  reference?: unknown
  note?: unknown
}

/**
 * Secretary may change ONLY `amount` on a normal `payment` row.
 * Any other field in the body, or discount/refund rows → 403, no writes.
 */
export function assertSecretaryAmountOnlyPatch(input: {
  gate: PaymentEditActorGate
  kind: string
  body: SecretaryPatchBody
}): void {
  if (!input.gate.secretaryEdit) return
  if (input.kind !== "payment") throw new HttpError(403, SECRETARY_AMOUNT_ONLY)
  const keys = Object.keys(input.body).filter((k) => input.body[k as keyof SecretaryPatchBody] !== undefined)
  if (keys.length === 0 || keys.some((k) => k !== "amount")) {
    throw new HttpError(403, SECRETARY_AMOUNT_ONLY)
  }
  if (typeof input.body.amount !== "number") throw new HttpError(403, SECRETARY_AMOUNT_ONLY)
}
