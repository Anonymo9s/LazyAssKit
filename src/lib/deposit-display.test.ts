import { describe, expect, it } from "vitest"
import { displayDepositAmount } from "@/lib/deposit-display"

describe("displayDepositAmount", () => {
  it("prefers depositAmount when prepaid mirror is 0 (wallet ON)", () => {
    expect(displayDepositAmount({ prepaidAmount: 0, depositAmount: 3_000_000 })).toBe(3_000_000)
  })

  it("falls back to prepaidAmount for legacy holds", () => {
    expect(displayDepositAmount({ prepaidAmount: 2_000_000 })).toBe(2_000_000)
  })

  it("returns 0 when neither is set", () => {
    expect(displayDepositAmount({ prepaidAmount: 0, depositAmount: 0 })).toBe(0)
    expect(displayDepositAmount({})).toBe(0)
  })
})
