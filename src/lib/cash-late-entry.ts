/**
 * ص5 after-hours / late entry — toggle + closed-day helpers (client-safe; no DB).
 * Default OFF: secretary must reopen a closed day before posting.
 */

/** Per-tenant + env rollback for late-entry-without-reopen (default OFF). */
export function isCashLateEntry(config?: unknown): boolean {
  const env = process.env.CASH_LATE_ENTRY
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashLateEntry
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  return false
}
