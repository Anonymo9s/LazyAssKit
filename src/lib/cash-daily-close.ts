/**
 * ص4 daily cash close — reconcile helpers (client-safe; no DB).
 * Toggle defaults OFF; ON requires POS slip + transfer entered amounts.
 */

export type MethodBucketTotals = {
  pos: number
  cash: number
  transfer: number
  cheque?: number
  credit?: number
}

/** Per-tenant + env rollback for closing redesign (default OFF). */
export function isCashDailyClose(config?: unknown): boolean {
  const env = process.env.CASH_DAILY_CLOSE
  if (env === "0" || env === "false") return false
  if (env === "1" || env === "true") return true
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashDailyClose
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  return false
}

/**
 * Expected buckets for close reconcile.
 * POS expected = pos + cash (clinic takes no drawer cash).
 * Transfer expected = transfer only.
 * Unassigned = methodless till (recordPaid + bare prepaid) — excluded from compares.
 */
export function closeReconcileBuckets(input: {
  byMethod: MethodBucketTotals
  recordPaid: number
  prepaid: number
}): {
  posExpected: number
  transferExpected: number
  unassigned: number
} {
  const pos = Number(input.byMethod.pos) || 0
  const cash = Number(input.byMethod.cash) || 0
  const transfer = Number(input.byMethod.transfer) || 0
  return {
    posExpected: pos + cash,
    transferExpected: transfer,
    unassigned: (Number(input.recordPaid) || 0) + (Number(input.prepaid) || 0),
  }
}

/** Signed variance: entered − expected (rial). No amount cap. */
export function closeBucketVariance(expected: number, entered: number): number {
  return entered - expected
}

/** Owner: short reason required when any bucket variance ≠ 0. */
export function needsCloseVarianceReason(posVariance: number, transferVariance: number): boolean {
  return posVariance !== 0 || transferVariance !== 0
}

/** Valid till method enum for new paidAmount / prepaid entries. */
export const TILL_METHODS = ["pos", "cash", "transfer", "credit", "cheque"] as const
export type TillMethod = (typeof TILL_METHODS)[number]

export function isTillMethod(value: unknown): value is TillMethod {
  return typeof value === "string" && (TILL_METHODS as readonly string[]).includes(value)
}
