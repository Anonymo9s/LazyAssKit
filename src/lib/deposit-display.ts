/**
 * Display amount for ص2/wallet deposit chips.
 * Under wallet, prepaidAmount mirror is 0 — prefer custom.deposit amount.
 */
export function displayDepositAmount(row: {
  prepaidAmount?: number | null
  depositAmount?: number | null
}): number {
  if (typeof row.depositAmount === "number" && row.depositAmount > 0) return row.depositAmount
  if (typeof row.prepaidAmount === "number" && row.prepaidAmount > 0) return row.prepaidAmount
  return 0
}
