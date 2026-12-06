import { describe, expect, it } from "vitest"
import {
  filterServicesByCategory,
  filterServicesByQuery,
  rankServicesForPicker,
} from "@/lib/service-picker-rank"

const services = [
  { id: "1", name: "بوتاکس پیشانی", categoryId: "c", category: "بوتاکس", usageCount: 2 },
  { id: "2", name: "PRP پوست", categoryId: "e", category: "پوست", usageCount: 9 },
  { id: "3", name: "لیزر مو", categoryId: "d", category: "لیزر", usageCount: 5, aliases: ["laser"] },
]

describe("filterServicesByQuery", () => {
  it("matches Persian yeh variants and Latin aliases", () => {
    expect(filterServicesByQuery(services, "زيبايي").map((s) => s.id)).toEqual([])
    expect(filterServicesByQuery(services, "بوتاکس").map((s) => s.id)).toEqual(["1"])
    expect(filterServicesByQuery(services, "prp").map((s) => s.id)).toEqual(["2"])
    expect(filterServicesByQuery(services, "LASER").map((s) => s.id)).toEqual(["3"])
  })
})

describe("rankServicesForPicker", () => {
  it("puts recent ahead of most-used, then usage", () => {
    const ranked = rankServicesForPicker(services, ["3", "1"])
    expect(ranked.map((s) => s.id)).toEqual(["3", "1", "2"])
  })
})

describe("filterServicesByCategory", () => {
  it("keeps services in the subtree", () => {
    const subtree = new Set(["b", "c"])
    expect(filterServicesByCategory(services, "b", subtree).map((s) => s.id)).toEqual(["1"])
  })
})
