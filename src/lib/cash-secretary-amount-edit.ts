/**
 * Secretary payment-amount edit on today's open cash day (LAZ-197).
 * Default OFF — flag OFF ⇒ behaviour identical to manager-only master.
 */

/** Per-tenant + env rollback (default OFF). */
export function isCashSecretaryAmountEdit(config?: unknown): boolean {
  const env = process.env.CASH_SECRETARY_AMOUNT_EDIT
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashSecretaryAmountEdit
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  return false
}
