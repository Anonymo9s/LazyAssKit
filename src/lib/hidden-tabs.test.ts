import { describe, expect, it } from "vitest"

import { isPathHidden } from "./hidden-tabs"

describe("isPathHidden", () => {
  it("خود تب و زیرمسیرش را می‌بندد", () => {
    expect(isPathHidden("/patients", ["/patients"])).toBe(true)
    expect(isPathHidden("/patients/abc", ["/patients"])).toBe(true)
  })

  it("مسیر هم‌پیشوند ولی جدا را نمی‌بندد", () => {
    expect(isPathHidden("/patients-old", ["/patients"])).toBe(false)
    expect(isPathHidden("/cash", ["/patients"])).toBe(false)
  })

  it("صفحهٔ اول را قفل نمی‌کند", () => {
    expect(isPathHidden("/", ["/"])).toBe(false)
  })
})
