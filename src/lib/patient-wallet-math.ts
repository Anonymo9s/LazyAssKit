/**
 * Client-safe wallet math helpers (no DB / pg imports).
 */

/** Spendable wallet cash: total − held, never negative-looking. */
export function walletAvailableAmount(balance: number, held: number): number {
  const total = Number.isFinite(balance) ? Math.round(balance) : 0
  const locked = Number.isFinite(held) ? Math.max(0, Math.round(held)) : 0
  return Math.max(0, total - locked)
}
