import { describe, expect, it } from "vitest"
import { walletAvailableAmount } from "@/lib/patient-wallet-math"
import { formatRial } from "@/components/money"

describe("walletAvailableAmount", () => {
  it("is total minus held with non-negative result", () => {
    expect(walletAvailableAmount(3_000_000, 1_000_000)).toBe(2_000_000)
    expect(walletAvailableAmount(1_000_000, 0)).toBe(1_000_000)
    expect(walletAvailableAmount(500_000, 500_000)).toBe(0)
  })

  it("never returns a negative available amount", () => {
    expect(walletAvailableAmount(100, 500)).toBe(0)
    expect(walletAvailableAmount(Number.NaN, 10)).toBe(0)
    expect(walletAvailableAmount(10, Number.NaN)).toBe(10)
    expect(walletAvailableAmount(10, -5)).toBe(10)
  })

  it("formats with Persian grouped digits for the tile", () => {
    expect(formatRial(walletAvailableAmount(3_000_000, 1_000_000))).toBe("۲٬۰۰۰٬۰۰۰ ریال")
    expect(formatRial(walletAvailableAmount(100, 500))).toBe("۰ ریال")
  })
})
