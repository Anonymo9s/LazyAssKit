/**
 * Manager-dashboard revenue math — pure, so KPI formulas stay testable without DB.
 *
 * Locked (LAZ-57 / Owner): top-line «درآمد» is **net** after record discounts and
 * cash-desk reductions, plus package money on the **same date basis as settlement**
 * (`packageMoneyWindow`: cash on create, cheque/credit on dueDate).
 */

export type ManagerRevenueInput = {
  /** Σ confirmed `service_records.amount` in the window */
  confirmedAmountSum: number
  /** Σ confirmed `service_records.discount` in the window */
  confirmedDiscountSum: number
  /** Desk discount + refund-loss allocated to those confirmed records (`deskTotal`) */
  deskTotal: number
  /** Package instalments/refunds in the settlement window (already signed) */
  packageNetInSettlementWindow: number
}

/** Confirmed service net before desk / packages */
export function confirmedServicesNet(amountSum: number, discountSum: number): number {
  return amountSum - discountSum
}

/**
 * KPI درآمد: service nets − desk reductions + package money in settlement window.
 * Example: 10_000_000 amount, 2_000_000 record discount, 500_000 desk, 4_000_000 package
 * → 11_500_000.
 */
export function managerRevenueNet(input: ManagerRevenueInput): number {
  return (
    confirmedServicesNet(input.confirmedAmountSum, input.confirmedDiscountSum) -
    input.deskTotal +
    input.packageNetInSettlementWindow
  )
}
