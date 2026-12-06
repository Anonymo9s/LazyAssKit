import { describe, expect, it } from "vitest"
import { HttpError } from "@/lib/api-utils"
import { assertDeskLateCashDay } from "@/lib/cash-day"
import { canWriteWalletKind } from "@/lib/patient-wallet-auth"

describe("appointment-less wallet topup gates", () => {
  it("secretary and manager may topup; provider/line may not", () => {
    expect(canWriteWalletKind({ role: "secretary", uid: "s1" }, "topup")).toBe(true)
    expect(canWriteWalletKind({ role: "management", uid: "m1" }, "topup")).toBe(true)
    expect(canWriteWalletKind({ role: "line", uid: "l1" }, "topup")).toBe(false)
    expect(canWriteWalletKind({ role: "sales", uid: "x1" }, "topup")).toBe(false)
  })

  it("same-day topup needs no late reason", () => {
    expect(
      assertDeskLateCashDay({
        cashDay: "2026-12-05",
        today: "2026-12-05",
        manager: false,
        lateReason: null,
      }),
    ).toBe("")
  })

  it("secretary late topup inside 7-day window requires reason", () => {
    expect(() =>
      assertDeskLateCashDay({
        cashDay: "2026-12-01",
        today: "2026-12-05",
        manager: false,
        lateReason: "  ",
      }),
    ).toThrow(HttpError)

    expect(
      assertDeskLateCashDay({
        cashDay: "2026-12-01",
        today: "2026-12-05",
        manager: false,
        lateReason: "واریز جامانده",
      }),
    ).toBe("واریز جامانده")
  })

  it("secretary cannot topup older than 7 days; manager can with reason", () => {
    expect(() =>
      assertDeskLateCashDay({
        cashDay: "2026-11-20",
        today: "2026-12-05",
        manager: false,
        lateReason: "قدیمی",
      }),
    ).toThrow(HttpError)

    expect(
      assertDeskLateCashDay({
        cashDay: "2026-11-20",
        today: "2026-12-05",
        manager: true,
        lateReason: "اصلاح صندوق",
      }),
    ).toBe("اصلاح صندوق")
  })
})
