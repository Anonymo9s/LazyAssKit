import { describe, expect, it } from "vitest"
import {
  categoryScopesOverlap,
  categoryScopeCovers,
  lineScopeCovers,
  lineScopesOverlap,
  lineScopeScore,
} from "./contract-scope"

const tree = [
  { id: "root", parentId: null, lineId: null, name: "زیبایی پزشکی", sortOrder: 0 },
  { id: "leaf", parentId: "root", lineId: null, name: "بوتاکس", sortOrder: 0 },
  { id: "other", parentId: null, lineId: null, name: "زنان", sortOrder: 1 },
]

describe("lineScopesOverlap (LAZ-84)", () => {
  it("rejects two globals or same line", () => {
    expect(lineScopesOverlap(null, null)).toBe(true)
    expect(lineScopesOverlap("G", "G")).toBe(true)
  })

  it("allows global + line-specific and disjoint lines", () => {
    expect(lineScopesOverlap(null, "G")).toBe(false)
    expect(lineScopesOverlap("G", "B")).toBe(false)
  })
})

describe("lineScopeCovers / score", () => {
  it("global covers all; line-specific only matching line", () => {
    expect(lineScopeCovers(null, "G")).toBe(true)
    expect(lineScopeCovers("G", "G")).toBe(true)
    expect(lineScopeCovers("G", "B")).toBe(false)
    expect(lineScopeScore(null)).toBe(0)
    expect(lineScopeScore("G")).toBe(1)
  })
})

describe("categoryScopesOverlap (legacy helpers retained)", () => {
  it("rejects two globals or ancestor/descendant", () => {
    expect(
      categoryScopesOverlap(
        tree,
        { categoryId: null, serviceCategory: null },
        { categoryId: null, serviceCategory: null },
      ),
    ).toBe(true)
    expect(
      categoryScopesOverlap(
        tree,
        { categoryId: "root", serviceCategory: "زیبایی پزشکی" },
        { categoryId: "leaf", serviceCategory: "بوتاکس" },
      ),
    ).toBe(true)
  })

  it("allows one global catch-all with a deeper scoped specialty", () => {
    expect(
      categoryScopesOverlap(
        tree,
        { categoryId: null, serviceCategory: null },
        { categoryId: "leaf", serviceCategory: "بوتاکس" },
      ),
    ).toBe(false)
  })

  it("allows disjoint branches", () => {
    expect(
      categoryScopesOverlap(
        tree,
        { categoryId: "leaf", serviceCategory: "بوتاکس" },
        { categoryId: "other", serviceCategory: "زنان" },
      ),
    ).toBe(false)
  })
})

describe("categoryScopeCovers (legacy)", () => {
  it("parent scope covers child record", () => {
    expect(
      categoryScopeCovers(
        tree,
        { categoryId: "root", serviceCategory: "زیبایی پزشکی" },
        { categoryId: "leaf", serviceCategory: "بوتاکس" },
      ),
    ).toBe(true)
  })
})
