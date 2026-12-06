/**
 * ص7 Excel money from shared ledger — toggle (client-safe; no DB).
 * Default OFF. Enable only after shared-ledger cutover is confirmed on prod.
 */

/** Per-tenant + env rollback for ledger-backed money Excel (default OFF). */
export function isCashExcelLedger(config?: unknown): boolean {
  const env = process.env.CASH_EXCEL_LEDGER
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashExcelLedger
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  return false
}
