import { describe, expect, it } from "vitest"
import {
  managerDashboardProfit,
  proRateRent,
  rentLinesOf,
  tehranDaysInMonth,
  tehranWindowDays,
} from "./dashboard-profit"

describe("managerDashboardProfit", () => {
  it("sums clinicNetAfterMaterials as KPI profit (SALES fixture shape)", () => {
    // Fixture from contract-discount-redesign: 10M/1M shared/1M clinic/2M mats/40%
    // → provider 5.4M, clinicShare 2.6M, clinicNetAfterMaterials 0.6M
    const totals = managerDashboardProfit([
      {
        clinicNetAfterMaterials: 600_000,
        clinicShare: 2_600_000,
        providerShare: 5_400_000,
        consumableCost: 2_000_000,
      },
    ])
    expect(totals.profit).toBe(600_000)
    expect(totals.clinicShare).toBe(2_600_000)
    expect(totals.providerShares).toBe(5_400_000)
    expect(totals.materials).toBe(2_000_000)
    expect(totals.contractRentFull).toBe(0)
    expect(totals.contractRent).toBe(0)
    // Not cash−shares: that would be wrong for this KPI
    expect(totals.profit).not.toBe(0)
  })

  it("aggregates multiple provider rows including clinic-only", () => {
    const totals = managerDashboardProfit([
      {
        clinicNetAfterMaterials: 600_000,
        clinicShare: 2_600_000,
        providerShare: 5_400_000,
        consumableCost: 2_000_000,
      },
      {
        clinicNetAfterMaterials: 1_800_000,
        clinicShare: 1_800_000,
        providerShare: 4_200_000,
        consumableCost: 0,
      },
      {
        clinicNetAfterMaterials: 500_000,
        clinicShare: 500_000,
        providerShare: 0,
        consumableCost: 0,
      },
    ])
    expect(totals.profit).toBe(2_900_000)
    expect(totals.materials).toBe(2_000_000)
    expect(totals.providerShares).toBe(9_600_000)
  })

  it("excludes contract rent lines from profit and clinicShare (LAZ-163)", () => {
    // Fake: 12M service clinic net + 50M rent booked into clinicNetAfterMaterials
    const totals = managerDashboardProfit(
      [
        {
          clinicNetAfterMaterials: 12_000_000 + 50_000_000,
          clinicShare: 12_000_000 + 50_000_000,
          providerShare: 8_000_000,
          consumableCost: 1_000_000,
          detail: { lines: [{ type: "fixed_rent", amount: 50_000_000 }] },
        },
        {
          clinicNetAfterMaterials: 3_000_000,
          clinicShare: 3_000_000,
          providerShare: 0,
          consumableCost: 0,
          detail: { lines: [{ type: "clinic_owned", amount: 3_000_000 }] },
        },
      ],
      {
        // 30 Tehran days in a 30-day month → pro-rated rent = full
        from: new Date("2026-11-01T00:00:00+03:30"),
        to: new Date("2026-12-01T00:00:00+03:30"),
      },
    )
    expect(totals.profit).toBe(15_000_000)
    expect(totals.clinicShare).toBe(15_000_000)
    expect(totals.contractRentFull).toBe(50_000_000)
    expect(totals.contractRent).toBe(50_000_000)
    expect(totals.providerShares).toBe(8_000_000)
    expect(totals.materials).toBe(1_000_000)
    // Settlement row totals are unchanged inputs — we only reshape display
    expect(rentLinesOf({
      clinicNetAfterMaterials: 62_000_000,
      clinicShare: 62_000_000,
      providerShare: 8_000_000,
      consumableCost: 1_000_000,
      detail: { lines: [{ type: "fixed_rent", amount: 50_000_000 }] },
    })).toBe(50_000_000)
  })

  it("pro-rates rent for a 7-day window inside a 30-day month", () => {
    const totals = managerDashboardProfit(
      [
        {
          clinicNetAfterMaterials: 2_000_000 + 30_000_000,
          clinicShare: 2_000_000 + 30_000_000,
          providerShare: 0,
          consumableCost: 0,
          detail: { lines: [{ type: "fixed_rent", amount: 30_000_000 }] },
        },
      ],
      {
        from: new Date("2026-11-01T00:00:00+03:30"),
        to: new Date("2026-11-08T00:00:00+03:30"),
      },
    )
    expect(totals.profit).toBe(2_000_000)
    expect(totals.contractRentFull).toBe(30_000_000)
    // 7/30 × 30M = 7M
    expect(totals.contractRent).toBe(7_000_000)
    expect(totals.windowDays).toBe(7)
    expect(totals.daysInMonth).toBe(30)
  })

  it("does not mutate settlement-shaped row numbers (display reshape only)", () => {
    const row = {
      clinicNetAfterMaterials: 55_000_000,
      clinicShare: 55_000_000,
      providerShare: 1_000_000,
      consumableCost: 0,
      detail: { lines: [{ type: "fixed_rent", amount: 50_000_000 }] },
    }
    const before = { ...row, detail: { lines: [...row.detail.lines] } }
    managerDashboardProfit([row], {
      from: new Date("2026-04-01T00:00:00+03:30"),
      to: new Date("2026-05-01T00:00:00+03:30"),
    })
    expect(row).toEqual(before)
    // Engine-style identity of the raw row still includes rent
    expect(row.clinicNetAfterMaterials).toBe(55_000_000)
  })
})

describe("proRateRent / calendar helpers", () => {
  it("counts half-open Tehran window days", () => {
    expect(
      tehranWindowDays(
        new Date("2026-11-01T00:00:00+03:30"),
        new Date("2026-11-08T00:00:00+03:30"),
      ),
    ).toBe(7)
    expect(
      tehranWindowDays(
        new Date("2026-11-01T00:00:00+03:30"),
        new Date("2026-12-01T00:00:00+03:30"),
      ),
    ).toBe(30)
  })

  it("knows days in Tehran calendar months", () => {
    expect(tehranDaysInMonth(new Date("2026-11-15T12:00:00+03:30"))).toBe(30)
    expect(tehranDaysInMonth(new Date("2026-02-10T12:00:00+03:30"))).toBe(28)
  })

  it("scales 90 days against a 30-day month to ~3× monthly rent", () => {
    const { proRated, windowDays, daysInMonth } = proRateRent(
      10_000_000,
      new Date("2026-09-01T00:00:00+03:30"),
      new Date("2026-11-30T00:00:00+03:30"),
    )
    expect(windowDays).toBe(90)
    expect(daysInMonth).toBe(30)
    expect(proRated).toBe(30_000_000)
  })
})
