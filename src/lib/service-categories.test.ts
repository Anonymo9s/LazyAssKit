import { describe, expect, it } from "vitest"
import {
  buildCategoryTree,
  categoriesForLine,
  categoryDepth,
  categoryPath,
  categorySubtreeIds,
  descendantIds,
  MAX_CATEGORY_DEPTH,
  reorderSiblingSortOrders,
  wouldCreateCycle,
  wouldExceedMaxDepth,
  type CategoryNode,
} from "@/lib/service-categories"

const flat: CategoryNode[] = [
  { id: "f", parentId: null, lineId: "B", name: "فیلر", sortOrder: 0 },
  { id: "x", parentId: null, lineId: "B", name: "بوتاکس", sortOrder: 1 },
  { id: "m", parentId: null, lineId: "B", name: "مزوفیلر", sortOrder: 2 },
  { id: "o", parentId: null, lineId: "B", name: "سایر", sortOrder: 3 },
  { id: "l", parentId: null, lineId: "L", name: "لیزر", sortOrder: 0 },
]

/** Legacy nested fixture — still used by settlement helpers until prepare clears parents */
const nested: CategoryNode[] = [
  { id: "a", parentId: null, lineId: "B", name: "زیبایی پزشکی", sortOrder: 0 },
  { id: "b", parentId: "a", lineId: "B", name: "تزریقات", sortOrder: 0 },
  { id: "c", parentId: "b", lineId: "B", name: "بوتاکس", sortOrder: 1 },
]

describe("categoriesForLine", () => {
  it("returns only flat roots for that line", () => {
    expect(categoriesForLine(flat, "B").map((c) => c.id)).toEqual(["f", "x", "m", "o"])
    expect(categoriesForLine(flat, "L").map((c) => c.id)).toEqual(["l"])
  })
})

describe("flat depth policy", () => {
  it("rejects any nesting (MAX_CATEGORY_DEPTH = 0)", () => {
    expect(MAX_CATEGORY_DEPTH).toBe(0)
    expect(wouldExceedMaxDepth(flat, null, "f")).toBe(true)
    expect(wouldExceedMaxDepth(flat, null, null)).toBe(false)
  })
})

describe("buildCategoryTree / legacy nest helpers", () => {
  it("still walks leftover parent links", () => {
    const tree = buildCategoryTree(nested)
    expect(tree.map((n) => n.id)).toEqual(["a"])
    expect(tree[0]!.children[0]!.children.map((n) => n.id)).toEqual(["c"])
    expect(wouldCreateCycle(nested, "a", "c")).toBe(true)
    expect(categoryDepth(nested, "c")).toBe(2)
    expect([...descendantIds(nested, "a")].sort()).toEqual(["b", "c"])
    expect([...categorySubtreeIds(nested, "b")].sort()).toEqual(["b", "c"])
    expect(categoryPath(nested, "c")).toEqual(["زیبایی پزشکی", "تزریقات", "بوتاکس"])
  })
})

describe("reorderSiblingSortOrders", () => {
  it("reorders within a line", () => {
    const patches = reorderSiblingSortOrders(flat, null, "o", 0, "B")
    expect(patches[0]).toEqual({ id: "o", sortOrder: 0 })
    expect(patches.find((p) => p.id === "f")?.sortOrder).toBe(1)
  })
})
