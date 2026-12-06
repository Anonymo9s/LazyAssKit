import { describe, expect, it } from "vitest"
import { BOOKED_ROW_MENU_BTN_CLASS, bookedRowMetaChipLabel } from "./booked-row-layout"

describe("booked row overflow menu hit target", () => {
  it("keeps ≥44px (min-h/w-11) on mobile and shrinks chrome on sm+", () => {
    expect(BOOKED_ROW_MENU_BTN_CLASS).toMatch(/\bmin-h-11\b/)
    expect(BOOKED_ROW_MENU_BTN_CLASS).toMatch(/\bmin-w-11\b/)
    expect(BOOKED_ROW_MENU_BTN_CLASS).toMatch(/\bsm:min-h-7\b/)
    expect(BOOKED_ROW_MENU_BTN_CLASS).toMatch(/\bsm:min-w-7\b/)
  })
})

describe("bookedRowMetaChipLabel", () => {
  it("keeps the real long service name for CSS ellipsis (never generic خدمت)", () => {
    expect(
      bookedRowMetaChipLabel({
        serviceName: "لیزر فول‌بادی ویژه بانوان",
        providerName: "دکتر نمونه",
      }),
    ).toBe("لیزر فول‌بادی ویژه بانوان")
  })

  it("falls back to provider, then optional meta, never invents خدمت", () => {
    expect(bookedRowMetaChipLabel({ providerName: "دکتر نمونه" })).toBe("دکتر نمونه")
    expect(bookedRowMetaChipLabel({ fallback: "خدمت · دکتر نمونه" })).toBe("خدمت · دکتر نمونه")
    expect(bookedRowMetaChipLabel({})).toBe("")
  })
})
