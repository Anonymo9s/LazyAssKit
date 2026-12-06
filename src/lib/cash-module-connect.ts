/**
 * ص6 module connect — single ledger writer enforcement toggle.
 * Default OFF. Cutover stays a separate flag (also default OFF).
 */

/** Per-tenant + env rollback for module-connect gates (default OFF). */
export function isCashModuleConnect(config?: unknown): boolean {
  const env = process.env.CASH_MODULE_CONNECT
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashModuleConnect
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  return false
}
