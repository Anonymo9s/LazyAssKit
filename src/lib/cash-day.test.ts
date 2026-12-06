import { describe, expect, it } from "vitest"
import { HttpError } from "@/lib/api-utils"
import { assertDeskLateCashDay } from "@/lib/cash-day"
import {
  addDays,
  deskCashWindowFloor,
  isWithinDeskCashWindow,
  prepaidForTill,
} from "@/lib/cash-day-window"

describe("desk cash window (۷ days inclusive)", () => {
  const today = "2026-11-27"

  it("floor is today minus 7", () => {
    expect(deskCashWindowFloor(today)).toBe("2026-11-20")
    expect(deskCashWindowFloor(today)).toBe(addDays(today, -7))
  })

  it("includes today and today-7", () => {
    expect(isWithinDeskCashWindow(today, today)).toBe(true)
    expect(isWithinDeskCashWindow("2026-11-20", today)).toBe(true)
    expect(isWithinDeskCashWindow("2026-11-23", today)).toBe(true)
  })

  it("excludes today-8 and future", () => {
    expect(isWithinDeskCashWindow("2026-11-19", today)).toBe(false)
    expect(isWithinDeskCashWindow("2026-11-28", today)).toBe(false)
  })
})

describe("prepaidForTill", () => {
  it("excludes canceled only; keeps booked/no_show/done", () => {
    expect(
      prepaidForTill([
        { status: "done", prepaidAmount: 1_000_000 },
        { status: "canceled", prepaidAmount: 2_000_000 },
        { status: "no_show", prepaidAmount: 3_000_000 },
        { status: "booked", prepaidAmount: 400_000 },
        { status: "confirmed", prepaidAmount: 100_000 },
      ]),
    ).toBe(4_500_000)
  })

  it("returns 0 when only canceled rows", () => {
    expect(prepaidForTill([{ status: "canceled", prepaidAmount: 9 }])).toBe(0)
  })

  it("skips prepaid when payment-rail deposit covers the hold (ص2)", () => {
    expect(
      prepaidForTill([
        { status: "booked", prepaidAmount: 1_000_000, hasDepositPayment: true },
        { status: "done", prepaidAmount: 500_000, hasDepositPayment: false },
      ]),
    ).toBe(500_000)
  })
})

describe("assertDeskLateCashDay", () => {
  const today = "2026-11-27"

  it("allows today without reason", () => {
    expect(assertDeskLateCashDay({ cashDay: today, today, manager: false, lateReason: null })).toBe("")
  })

  it("requires reason for late entry", () => {
    expect(() =>
      assertDeskLateCashDay({ cashDay: "2026-11-25", today, manager: false, lateReason: "  " }),
    ).toThrow(HttpError)
  })

  it("secretary day-7 with reason ok; day-8 forbidden", () => {
    expect(
      assertDeskLateCashDay({
        cashDay: "2026-11-20",
        today,
        manager: false,
        lateReason: "واریزی جامانده",
      }),
    ).toBe("واریزی جامانده")
    expect(() =>
      assertDeskLateCashDay({
        cashDay: "2026-11-19",
        today,
        manager: false,
        lateReason: "دیر",
      }),
    ).toThrow(HttpError)
  })

  it("manager beyond window with reason ok", () => {
    expect(
      assertDeskLateCashDay({
        cashDay: "2026-10-01",
        today,
        manager: true,
        lateReason: "اصلاح مدیر",
      }),
    ).toBe("اصلاح مدیر")
  })
})
