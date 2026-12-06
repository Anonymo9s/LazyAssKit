/**
 * Manager-dashboard «سود» — aligned with LAZ-67 / #34 settlement vocabulary.
 *
 * Owner lock: dashboard profit is clinic residual after materials
 * (`clinicNetAfterMaterials`), **not** cash drawer − provider shares.
 *
 * LAZ-163 (option 4): contract rent lines are **excluded** from the profit KPI
 * and shown as their own card, pro-rated to the dashboard window. Settlement
 * engine / month close / exports are untouched — this module only reshapes
 * display totals from already-computed settlement rows.
 */

import { tehranIsoDate } from "@/lib/date"

export type DashboardProfitRow = {
  clinicNetAfterMaterials: number
  clinicShare: number
  providerShare: number
  consumableCost: number
  /** Settlement detail lines — rent identified by type `fixed_rent` | `rent` */
  detail?: {
    lines?: ReadonlyArray<{ type?: unknown; amount?: unknown }>
  }
}

export type DashboardProfitTotals = {
  /**
   * Σ clinicNetAfterMaterials minus contract rent lines — KPI
   * «سود تعهدی (کار انجام‌شده)»
   */
  profit: number
  /** Σ clinicShare minus the same rent lines (keeps footnote coherent) */
  clinicShare: number
  /** Σ providerShare */
  providerShares: number
  /** Σ consumableCost (materials) */
  materials: number
  /** Σ rent lines (full monthly amount as settlement booked them) */
  contractRentFull: number
  /**
   * Rent pro-rated to the dashboard window:
   * full × (Tehran calendar days in [from,to)) / (days in Tehran month of `from`).
   * Fairer for 7/30/90 presets; settlement still books one full month per overlap.
   */
  contractRent: number
  /** Calendar days in the half-open window (Tehran) */
  windowDays: number
  /** Days in the Tehran calendar month containing `from` */
  daysInMonth: number
}

/** Sum rent line amounts on one settlement row (`fixed_rent` / `rent`). */
export function rentLinesOf(row: DashboardProfitRow): number {
  const lines = row.detail?.lines ?? []
  let sum = 0
  for (const line of lines) {
    if (line.type !== "fixed_rent" && line.type !== "rent") continue
    if (typeof line.amount === "number") sum += line.amount
  }
  return sum
}

/** Tehran calendar day count in half-open `[from, to)`. */
export function tehranWindowDays(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime()
  if (ms <= 0) return 0
  return Math.round(ms / 86_400_000)
}

/** Number of days in the Tehran calendar month that contains `at`. */
export function tehranDaysInMonth(at: Date): number {
  const iso = tehranIsoDate(at)
  const [y, m] = iso.split("-").map(Number)
  // Day 0 of next month = last day of this month (UTC noon avoids TZ edges)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/**
 * Pro-rate a full monthly rent figure across a dashboard window.
 * `full * windowDays / daysInMonth(from)`; clamps to ≥ 0; rounds to integer rial.
 */
export function proRateRent(full: number, from: Date, to: Date): {
  proRated: number
  windowDays: number
  daysInMonth: number
} {
  const windowDays = tehranWindowDays(from, to)
  const daysInMonth = tehranDaysInMonth(from)
  if (full <= 0 || windowDays <= 0 || daysInMonth <= 0) {
    return { proRated: 0, windowDays, daysInMonth }
  }
  return {
    proRated: Math.round((full * windowDays) / daysInMonth),
    windowDays,
    daysInMonth,
  }
}

/**
 * Aggregate settlement rows into dashboard profit KPIs.
 * Pass `from`/`to` (half-open) so rent can be pro-rated; without them,
 * `contractRent` equals the full booked rent (no scale).
 */
export function managerDashboardProfit(
  rows: readonly DashboardProfitRow[],
  window?: { from: Date; to: Date },
): DashboardProfitTotals {
  let profit = 0
  let clinicShare = 0
  let providerShares = 0
  let materials = 0
  let contractRentFull = 0
  for (const row of rows) {
    const rent = rentLinesOf(row)
    contractRentFull += rent
    profit += row.clinicNetAfterMaterials - rent
    clinicShare += row.clinicShare - rent
    providerShares += row.providerShare
    materials += row.consumableCost
  }
  if (!window) {
    return {
      profit,
      clinicShare,
      providerShares,
      materials,
      contractRentFull,
      contractRent: contractRentFull,
      windowDays: 0,
      daysInMonth: 0,
    }
  }
  const { proRated, windowDays, daysInMonth } = proRateRent(
    contractRentFull,
    window.from,
    window.to,
  )
  return {
    profit,
    clinicShare,
    providerShares,
    materials,
    contractRentFull,
    contractRent: proRated,
    windowDays,
    daysInMonth,
  }
}
