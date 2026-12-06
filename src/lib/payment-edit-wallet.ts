/**
 * When walletEnabledAt is ON, a deposit-rail payment amount edit must keep
 * wallet funding equal to the payment amount (append-only adjust for the gap).
 * Flag OFF ⇒ no wallet reads/writes.
 *
 * Idempotency: key includes a per-edit sequence token (payment.updatedAt before
 * the write) so 300→200→300→200 each get a distinct adjust. Replaying a request
 * after success is a no-op because gap against current funding is already 0.
 */
import { createHash } from "node:crypto"
import { and, eq, inArray, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { isDepositPaymentReference } from "@/lib/cash-deposit-refs"
import { isWalletEnabled, writeWalletEntry } from "@/lib/patient-wallet"
import type { SessionPayload } from "@/lib/session"

const entries = schema.patientWalletEntries

/** Deterministic UUID — same sequence token + amounts ⇒ one row (retry-safe). */
export function paymentEditWalletIdempotencyKey(
  tenantId: string,
  paymentId: string,
  sequenceToken: string,
  oldAmount: number,
  newAmount: number,
): string {
  const h = createHash("sha256")
    .update(
      `payment-edit-wallet:${tenantId}:${paymentId}:${sequenceToken}:${oldAmount}:${newAmount}`,
    )
    .digest()
  const bytes = Buffer.from(h.subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function paymentFundsWalletCredit(reference: string | null | undefined): boolean {
  return isDepositPaymentReference(reference)
}

/** Topups + payment-edit adjusts earmarked on the appointment (= funded credit). */
export async function sumDepositFundingForAppointment(
  tx: Tx,
  appointmentId: string,
): Promise<number> {
  const [row] = await tx
    .select({
      total: sql<number>`coalesce(sum(${entries.amount}), 0)::bigint`,
    })
    .from(entries)
    .where(
      and(
        eq(entries.appointmentId, appointmentId),
        inArray(entries.kind, ["topup", "adjust"]),
      ),
    )
  return Number(row?.total ?? 0)
}

/**
 * Reconcile wallet after a payment amount change. No-op when wallet OFF,
 * funding already matches, or payment did not fund wallet credit.
 */
export async function reconcileWalletForPaymentAmountEdit(
  tx: Tx,
  input: {
    tenantId: string
    config: unknown
    paymentId: string
    appointmentId: string
    patientId: string
    reference: string | null | undefined
    oldAmount: number
    newAmount: number
    /** payment.updatedAt before this edit — unique per successful write */
    sequenceToken: string
    session: Pick<SessionPayload, "role" | "uid">
  },
): Promise<{ touched: boolean; created: boolean; gap: number }> {
  if (!isWalletEnabled(input.config)) return { touched: false, created: false, gap: 0 }
  if (!paymentFundsWalletCredit(input.reference)) {
    return { touched: false, created: false, gap: 0 }
  }

  const linked = await sumDepositFundingForAppointment(tx, input.appointmentId)
  const gap = input.newAmount - linked
  if (gap === 0) return { touched: false, created: false, gap: 0 }

  const written = await writeWalletEntry(tx, {
    tenantId: input.tenantId,
    patientId: input.patientId,
    kind: "adjust",
    amount: gap,
    appointmentId: input.appointmentId,
    reason: `ویرایش مبلغ پرداخت ${input.paymentId}`,
    idempotencyKey: paymentEditWalletIdempotencyKey(
      input.tenantId,
      input.paymentId,
      input.sequenceToken,
      input.oldAmount,
      input.newAmount,
    ),
    createdBy: input.session.uid,
    session: input.session,
    walletEnabled: true,
    reconcileFromPaymentEdit: true,
  })
  return { touched: true, created: written.created, gap }
}
