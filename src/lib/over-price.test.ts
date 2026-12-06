import { describe, expect, it } from "vitest"
import {
  checkOverPrice,
  formatToman,
  OVER_PRICE_CODE,
  OVER_PRICE_MIN_EXPLANATION,
  overPriceBlockMessage,
  overPricePersistFields,
  patientInitials,
  resolveCatalogPrice,
  rialToToman,
  serviceMoneyParts,
} from "./over-price"

describe("over-price guard", () => {
  const catalog = 100_000_000 // 10M toman — co2 فرکشنال fixture scale

  it("allows equal or lower amounts without explanation", () => {
    expect(checkOverPrice(catalog, catalog, undefined)).toEqual({ over: false })
    expect(checkOverPrice(catalog - 1, catalog, "")).toEqual({ over: false })
    expect(checkOverPrice(0, catalog, null)).toEqual({ over: false })
  })

  it("blocks amount above catalog without a long enough explanation", () => {
    const entered = 2_000_000_000 // extra zero — the 2026-09-03 case shape
    const check = checkOverPrice(entered, catalog, "کوتاه")
    expect(check.over).toBe(true)
    if (!check.over) return
    expect(check.explanationOk).toBe(false)
    expect(check.difference).toBe(entered - catalog)
    expect(OVER_PRICE_CODE).toBe("over_price_requires_explanation")
  })

  it("allows amount above catalog with explanation ≥ min length", () => {
    const entered = 2_000_000_000
    const reason = "تایپ اشتباه نبود؛ بیمار ناحیهٔ اضافه خواست"
    expect(reason.trim().length).toBeGreaterThanOrEqual(OVER_PRICE_MIN_EXPLANATION)
    const check = checkOverPrice(entered, catalog, reason)
    expect(check.over).toBe(true)
    if (!check.over) return
    expect(check.explanationOk).toBe(true)
    const fields = overPricePersistFields(check, reason)
    expect(fields.overPriceExplanation).toBe(reason)
    expect(fields.overPriceCatalogAmount).toBe(catalog)
  })

  it("clears persist fields when not over-price", () => {
    expect(overPricePersistFields({ over: false }, "ignored")).toEqual({
      overPriceExplanation: null,
      overPriceCatalogAmount: null,
    })
  })

  it("formats toman for the Persian warning (rial ÷ 10)", () => {
    expect(rialToToman(100_000_000)).toBe(10_000_000)
    expect(formatToman(100_000_000)).toBe("10٬000٬000 تومان")
    expect(formatToman(2_000_000_000)).toBe("200٬000٬000 تومان")
    const msg = overPriceBlockMessage(100_000_000, 2_000_000_000)
    expect(msg).toContain("200٬000٬000 تومان")
    expect(msg).toContain("10٬000٬000 تومان")
    expect(msg).toContain(String(OVER_PRICE_MIN_EXPLANATION))
  })

  it("resolves catalog from defaultPrice (no override today)", () => {
    expect(resolveCatalogPrice({ defaultPrice: 50_000 })).toBe(50_000)
  })

  it("builds patient initials only (no full name leak)", () => {
    expect(patientInitials("علی رضایی")).toMatch(/[علی‌ر]/)
    expect(patientInitials("سارا")).toBe("س")
    expect(patientInitials("  ")).toBe("—")
  })

  it("dashboard money parts: net after discount (200M gross + 200M discount → 0)", () => {
    // Mirrors the wrong dashboard case: amount 2B rial (=200M toman), full discount
    const parts = serviceMoneyParts(2_000_000_000, 2_000_000_000)
    expect(parts).toEqual({
      gross: 2_000_000_000,
      discount: 2_000_000_000,
      net: 0,
    })
  })
})
