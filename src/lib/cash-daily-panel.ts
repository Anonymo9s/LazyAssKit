/**
 * ص3 daily cash panel helpers — client-safe (no DB imports).
 * Toggle defaults ON; OFF restores legacy strip without migration.
 */

/** Per-tenant + env rollback for the new daily panel (default ON). */
export function isCashDailyPanel(config?: unknown): boolean {
  const env = process.env.CASH_DAILY_PANEL
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return true
  const raw = (config as Record<string, unknown>).cashDailyPanel
  if (raw === false || raw === 0 || raw === "0" || raw === "false") return false
  return true
}

export type DepositHeldRow = {
  depositPhase?: string | null
  prepaidAmount?: number
  /** Prefer custom.deposit.amount when known */
  depositAmount?: number
}

/**
 * Held بیعانه stock for the day panel breakdown line.
 * Includes `held` and `pending_no_show` only — never refunded/retained/none.
 */
export function depositHeldForTill(rows: ReadonlyArray<DepositHeldRow>): number {
  return rows.reduce((sum, r) => {
    const phase = r.depositPhase ?? "none"
    if (phase !== "held" && phase !== "pending_no_show") return sum
    const amount =
      typeof r.depositAmount === "number" && r.depositAmount > 0
        ? r.depositAmount
        : typeof r.prepaidAmount === "number" && r.prepaidAmount > 0
          ? r.prepaidAmount
          : 0
    return sum + amount
  }, 0)
}

export type CashDayReceivedInput = {
  cutover: boolean
  payments: number
  refunds: number
  recordPaid: number
  prepaid: number
  pkgReceived: number
  ledgerReceived: number
  /** Breakdown only — MUST NOT be added into received */
  depositHeld: number
}

/**
 * «دریافتی این روز». `depositHeld` is accepted so callers cannot accidentally
 * fold it in — it is ignored by design.
 */
export function cashDayReceivedTotal(input: CashDayReceivedInput): number {
  void input.depositHeld
  if (input.cutover) return input.ledgerReceived
  return input.payments - input.refunds + input.recordPaid + input.prepaid + input.pkgReceived
}
