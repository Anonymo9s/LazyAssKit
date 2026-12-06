import { describe, expect, it } from "vitest"
import { normalizePersianSearch, persianIncludes } from "@/lib/persian-search"

describe("normalizePersianSearch", () => {
  it("unifies Arabic yeh/kaf with Persian forms", () => {
    expect(normalizePersianSearch("زيبايي")).toBe(normalizePersianSearch("زیبایی"))
    expect(normalizePersianSearch("تزريقات")).toBe(normalizePersianSearch("تزریقات"))
    expect(normalizePersianSearch("پوست")).toBe(normalizePersianSearch("پوست"))
  })

  it("is case-insensitive for Latin acronyms", () => {
    expect(normalizePersianSearch("PRP")).toBe("prp")
    expect(persianIncludes("تزریق PRP صورت", "prp")).toBe(true)
    expect(persianIncludes("تزریق PRP صورت", "PrP")).toBe(true)
  })

  it("maps Persian/Arabic digits to Latin", () => {
    expect(normalizePersianSearch("بوتاکس ۲")).toBe(normalizePersianSearch("بوتاکس 2"))
  })
})

describe("persianIncludes", () => {
  it("matches across yeh variants in needle and haystack", () => {
    expect(persianIncludes("زیبایی پزشکی", "زيبايي")).toBe(true)
    expect(persianIncludes("تزریقات", "تزريق")).toBe(true)
  })

  it("empty needle matches everything", () => {
    expect(persianIncludes("هر چیزی", "  ")).toBe(true)
  })
})
