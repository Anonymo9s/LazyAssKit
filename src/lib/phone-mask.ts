/**
 * Export-safe phone display: keep only last 4 digits.
 * Never use for manager M0 full-phone pack (P4).
 */
export function maskPhoneLast4(phone: string | null | undefined): string {
  if (phone == null || phone === "") return ""
  const digits = String(phone).replace(/\D/g, "")
  if (!digits) return "***"
  return `***${digits.slice(-4)}`
}
