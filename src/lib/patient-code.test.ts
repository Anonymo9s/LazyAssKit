import { describe, expect, it } from "vitest"
// قالب دوحرفی (`FM3046` یعنی فیشالِ محمدی) روی همین تابع سوار است: پیشوند
// چندحرفی نباید کدهای هم‌حرفِ اول را با هم قاطی کند.
import { isUniqueViolation, maxCodeSuffix } from "./patient-code"

describe("maxCodeSuffix", () => {
  it("starts from zero on an empty line", () => {
    expect(maxCodeSuffix([], "P")).toBe(0)
  })

  it("takes the numeric max, not the lexicographic one", () => {
    expect(maxCodeSuffix(["P1", "P9", "P10", "P2"], "P")).toBe(10)
  })

  it("ignores codes of other lines and malformed suffixes", () => {
    // پیشوند `P` کد لاین `PL` را هم می‌گیرد؛ نباید شمرده شود
    expect(maxCodeSuffix(["PL99", "P3", "L100", "Pabc", "P"], "P")).toBe(3)
  })

  it("two-letter prefixes stay apart: FM never counts FT", () => {
    const codes = ["FM3046", "FM7", "FT1", "FT900", "SF12"]
    expect(maxCodeSuffix(codes, "FM")).toBe(3046)
    expect(maxCodeSuffix(codes, "FT")).toBe(900)
    expect(maxCodeSuffix(codes, "SF")).toBe(12)
  })

  it("single-letter line prefix ignores its own two-letter children", () => {
    // لاینی که تفکیک شخصی ندارد (`L`) نباید شمارهٔ `LX5` را مال خودش بداند
    expect(maxCodeSuffix(["L4", "LX5", "L11"], "L")).toBe(11)
  })
})

describe("isUniqueViolation", () => {
  it("detects the driver error both bare and wrapped by drizzle", () => {
    expect(isUniqueViolation(Object.assign(new Error("dup"), { code: "23505" }))).toBe(true)
    expect(isUniqueViolation(new Error("boom", { cause: { code: "23505" } }))).toBe(true)
  })

  it("does not swallow unrelated errors", () => {
    expect(isUniqueViolation(new Error("boom"))).toBe(false)
    expect(isUniqueViolation(Object.assign(new Error("fk"), { code: "23503" }))).toBe(false)
  })
})
