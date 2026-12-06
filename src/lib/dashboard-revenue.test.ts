import { describe, expect, it } from "vitest"
import { confirmedServicesNet, managerRevenueNet } from "./dashboard-revenue"

/**
 * Realistic Iranian rial fixtures (LAZ-57).
 * 1 toman = 10 rial; amounts are rial as stored by the API.
 */
describe("manager dashboard revenue (NET)", () => {
  it("subtracts record discounts from confirmed service amounts", () => {
    // Laser package day: 12_000_000 list, 1_500_000 management discount on the record
    expect(confirmedServicesNet(12_000_000, 1_500_000)).toBe(10_500_000)
  })

  it("LAZ-86: full discount on the 2B-rial typo case nets to zero (not 200M toman)", () => {
    // Catalog 100_000_000 rial; entered 2_000_000_000; full record discount settled it
    expect(confirmedServicesNet(2_000_000_000, 2_000_000_000)).toBe(0)
  })

  it("builds KPI درآمد as service net − desk reductions + settlement-window package money", () => {
    // Services 25_000_000 − 3_000_000 record discount = 22_000_000
    // Desk forgave another 1_000_000 across the visits
    // Package cash/cheque-due in the same window: +8_000_000 (refund −500_000 already netted)
    expect(
      managerRevenueNet({
        confirmedAmountSum: 25_000_000,
        confirmedDiscountSum: 3_000_000,
        deskTotal: 1_000_000,
        packageNetInSettlementWindow: 7_500_000,
      }),
    ).toBe(28_500_000)
  })

  it("does not treat missing desk reductions as blocking — zero desk leaves service net", () => {
    expect(
      managerRevenueNet({
        confirmedAmountSum: 10_000_000,
        confirmedDiscountSum: 0,
        deskTotal: 0,
        packageNetInSettlementWindow: 0,
      }),
    ).toBe(10_000_000)
  })

  it("keeps package money on the settlement date basis (caller supplies window sum)", () => {
    // Cheque created last month, due this month: only this month's packageNet is passed in
    expect(
      managerRevenueNet({
        confirmedAmountSum: 0,
        confirmedDiscountSum: 0,
        deskTotal: 0,
        packageNetInSettlementWindow: 40_000_000,
      }),
    ).toBe(40_000_000)
  })
})
