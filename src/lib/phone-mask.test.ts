import { describe, expect, it } from "vitest"
import { maskPhoneLast4 } from "./phone-mask"

describe("maskPhoneLast4", () => {
  it("keeps only the last four digits", () => {
    expect(maskPhoneLast4("09121234567")).toBe("***4567")
    expect(maskPhoneLast4("+98 912 123 4567")).toBe("***4567")
  })
  it("handles empty and short values", () => {
    expect(maskPhoneLast4(null)).toBe("")
    expect(maskPhoneLast4("")).toBe("")
    expect(maskPhoneLast4("12")).toBe("***12")
  })
})
