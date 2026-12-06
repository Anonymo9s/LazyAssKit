/**
 * Client-safe deposit reference helpers (ص2). No DB / HttpError imports.
 */

export const DEPOSIT_REF_PREFIX = "deposit:"
export const DEPOSIT_REFUND_REF_PREFIX = "deposit_refund:"

export function depositPaymentReference(appointmentId: string): string {
  return `${DEPOSIT_REF_PREFIX}${appointmentId}`
}

export function depositRefundReference(appointmentId: string): string {
  return `${DEPOSIT_REFUND_REF_PREFIX}${appointmentId}`
}

export function isDepositPaymentReference(reference: string | null | undefined): boolean {
  return (
    typeof reference === "string" &&
    reference.startsWith(DEPOSIT_REF_PREFIX) &&
    !reference.startsWith(DEPOSIT_REFUND_REF_PREFIX)
  )
}

export function isDepositRefundReference(reference: string | null | undefined): boolean {
  return typeof reference === "string" && reference.startsWith(DEPOSIT_REFUND_REF_PREFIX)
}

/** Till/visit lines that are the ص2 deposit rail (hold or its refund). */
export function isDepositRailReference(reference: string | null | undefined): boolean {
  return isDepositPaymentReference(reference) || isDepositRefundReference(reference)
}
