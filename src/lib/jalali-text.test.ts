import { describe, expect, it } from "vitest"
import { jalaliTextToIso } from "./date"

describe("jalaliTextToIso", () => {
  it("accepts Latin and Persian digits and any separator", () => {
    expect(jalaliTextToIso("1405/06/01")).toBe("2026-08-23")
    expect(jalaliTextToIso("۱۴۰۵/۰۶/۰۱")).toBe("2026-08-23")
    expect(jalaliTextToIso("1405-6-1")).toBe("2026-08-23")
    expect(jalaliTextToIso("1405 06 18")).toBe("2026-09-09")
    expect(jalaliTextToIso("14050601")).toBe("2026-08-23")
  })
  it("rejects garbage", () => {
    expect(jalaliTextToIso("")).toBeNull()
    expect(jalaliTextToIso("1405/13/01")).toBeNull()
    expect(jalaliTextToIso("6/1")).toBeNull()
  })
})
