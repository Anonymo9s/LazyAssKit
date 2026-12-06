import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildReceivableDrilldown,
  managerDashboardReceivables,
  packageOutstandingOf,
  serviceOutstandingOf,
} from "./dashboard-receivables"

describe("managerDashboardReceivables", () => {
  it("sums visit remaining for appointments with unpaid confirmed work", () => {
    // Fake visit: 10M billed, 1M record discount, 3M paid on record, 1M prepaid, 1M desk discount
    // remaining = (10M-1M) - 3M - 1M - 1M = 4M
    const totals = managerDashboardReceivables({
      appointments: [
        {
          prepaidAmount: 1_000_000,
          services: [
            {
              amount: 10_000_000,
              discount: 1_000_000,
              paidAmount: 3_000_000,
              confirmed: true,
            },
          ],
          payments: [{ kind: "discount", amount: 1_000_000 }],
        },
      ],
      walkIns: [],
      packages: [],
    })
    expect(totals.serviceOutstanding).toBe(4_000_000)
    expect(totals.packageOutstanding).toBe(0)
    expect(totals.patientReceivables).toBe(4_000_000)
  })

  it("includes walk-in net − paidAmount and ignores settled visits", () => {
    const totals = managerDashboardReceivables({
      appointments: [
        {
          prepaidAmount: 0,
          services: [
            { amount: 5_000_000, discount: 0, paidAmount: 5_000_000, confirmed: true },
          ],
          payments: [],
        },
      ],
      walkIns: [{ amount: 2_000_000, discount: 200_000, paidAmount: 500_000 }],
      packages: [],
    })
    expect(totals.serviceOutstanding).toBe(1_300_000)
    expect(totals.patientReceivables).toBe(1_300_000)
  })

  it("adds uncanceled package sale balance; skips canceled", () => {
    const totals = managerDashboardReceivables({
      appointments: [],
      walkIns: [],
      packages: [
        { priceAtSale: 20_000_000, paidAmount: 8_000_000, canceledAt: null },
        { priceAtSale: 5_000_000, paidAmount: 1_000_000, canceledAt: "2026-11-01" },
        { priceAtSale: 3_000_000, paidAmount: 3_000_000, canceledAt: null },
      ],
    })
    expect(totals.packageOutstanding).toBe(12_000_000)
    expect(totals.patientReceivables).toBe(12_000_000)
  })

  it("combines service + package outstanding (fake LAZ-163 example)", () => {
    // Before rent split context: unpaid laser 10M + package remaining 2M
    const totals = managerDashboardReceivables({
      appointments: [
        {
          prepaidAmount: 0,
          services: [
            { amount: 10_000_000, discount: 0, paidAmount: 0, confirmed: true },
          ],
          payments: [],
        },
      ],
      walkIns: [],
      packages: [{ priceAtSale: 5_000_000, paidAmount: 3_000_000, canceledAt: null }],
    })
    expect(totals.serviceOutstanding).toBe(10_000_000)
    expect(totals.packageOutstanding).toBe(2_000_000)
    expect(totals.patientReceivables).toBe(12_000_000)
  })

  it("does not treat recorded cheque/credit as a second receivable layer", () => {
    // Package already shows paidAmount including a cheque installment — remaining
    // is price − paid only. Adding cheque amount again would double-count.
    expect(
      packageOutstandingOf([
        { priceAtSale: 10_000_000, paidAmount: 4_000_000 /* includes 2M cheque */, canceledAt: null },
      ]),
    ).toBe(6_000_000)
  })
})

describe("serviceOutstandingOf", () => {
  it("excludes package sessions from visit remaining (fromPackage)", () => {
    const n = serviceOutstandingOf({
      appointments: [
        {
          prepaidAmount: 0,
          services: [
            { amount: 0, discount: 0, paidAmount: 0, fromPackage: true, confirmed: true },
            { amount: 4_000_000, discount: 0, paidAmount: 1_000_000, confirmed: true },
          ],
          payments: [{ kind: "payment", amount: 500_000 }],
        },
      ],
      walkIns: [],
    })
    // 4M − 1M − 0.5M = 2.5M; package session ignored
    expect(n).toBe(2_500_000)
  })
})

describe("buildReceivableDrilldown (card total == page total)", () => {
  it("sums row remaining to patientReceivables on fake throwaway data", () => {
    // Synthetic clinic window — never production phones/names.
    const drill = buildReceivableDrilldown({
      appointments: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          prepaidAmount: 0,
          patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          patientName: "مراجع ساختگی یک",
          patientCode: "SYN-1",
          patientPhone: "09000000001",
          itemName: "لیزر ساختگی",
          providerName: "پزشک ساختگی",
          at: "2026-11-20T10:00:00+03:30",
          services: [
            { amount: 10_000_000, discount: 0, paidAmount: 0, confirmed: true },
          ],
          payments: [],
        },
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          prepaidAmount: 1_000_000,
          patientId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          patientName: "مراجع ساختگی دو",
          patientCode: "SYN-2",
          patientPhone: "09000000002",
          itemName: "تزریق ساختگی",
          providerName: "پزشک ساختگی",
          at: "2026-11-21T11:00:00+03:30",
          services: [
            { amount: 5_000_000, discount: 0, paidAmount: 5_000_000, confirmed: true },
          ],
          payments: [],
        },
      ],
      walkIns: [
        {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          amount: 2_000_000,
          discount: 200_000,
          paidAmount: 500_000,
          patientId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          patientName: "مراجع ساختگی سه",
          patientCode: "SYN-3",
          patientPhone: "09000000003",
          itemName: "مشاوره ساختگی",
          providerName: "پزشک ساختگی",
          at: "2026-11-22T12:00:00+03:30",
        },
      ],
      packages: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          priceAtSale: 5_000_000,
          paidAmount: 3_000_000,
          canceledAt: null,
          patientId: "22222222-2222-4222-8222-222222222222",
          patientName: "مراجع ساختگی چهار",
          patientCode: "SYN-4",
          patientPhone: "09000000004",
          itemName: "دوره ساختگی",
          at: "2026-11-23T09:00:00+03:30",
        },
        {
          id: "33333333-3333-4333-8333-333333333333",
          priceAtSale: 1_000_000,
          paidAmount: 0,
          canceledAt: "2026-11-24",
          patientId: "44444444-4444-4444-8444-444444444444",
          patientName: "مراجع ساختگی لغو",
          patientCode: "SYN-X",
          patientPhone: null,
          itemName: "دوره لغو",
          at: "2026-11-24T09:00:00+03:30",
        },
      ],
    })

    // Settled appointment omitted from rows but still in KPI math as 0.
    // Unpaid laser 10M + walk-in 1.3M + package 2M = 13.3M
    expect(drill.serviceOutstanding).toBe(11_300_000)
    expect(drill.packageOutstanding).toBe(2_000_000)
    expect(drill.patientReceivables).toBe(13_300_000)
    expect(drill.rows.reduce((s, r) => s + r.remaining, 0)).toBe(drill.patientReceivables)
    expect(drill.patientReceivables).toBe(drill.serviceOutstanding + drill.packageOutstanding)
    expect(drill.rows.map((r) => r.remaining)).toEqual([10_000_000, 2_000_000, 1_300_000])
    expect(drill.rows.every((r) => r.remaining > 0)).toBe(true)
  })
})

describe("manager dashboard rent KPI card removed (LAZ-165)", () => {
  it("manager-view no longer renders اجاره‌ی قراردادها card", () => {
    const src = readFileSync(
      join(process.cwd(), "src/app/(app)/manager/manager-view.tsx"),
      "utf8",
    )
    expect(src).not.toContain('label="اجاره‌ی قراردادها"')
    expect(src).toContain('label="سود تعهدی (کار انجام‌شده)"')
    expect(src).toContain('href={drill("receivables")}')
    expect(src).toContain('label="طلب از بیماران"')
  })
})
