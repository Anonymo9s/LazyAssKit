import { describe, expect, it } from "vitest"
import {
  createMarketingSegmentSchema,
  marketingSegmentFiltersSchema,
  patchMarketingSegmentSchema,
} from "./marketing-segments"

describe("marketing segment schemas (Phase 3)", () => {
  it("accepts bank filters with allZones", () => {
    const parsed = createMarketingSegmentSchema.safeParse({
      name: "زنان همه مناطق",
      source: "bank",
      filters: { bank: { gender: "female", allZones: true } },
    })
    expect(parsed.success).toBe(true)
  })

  it("rejects bank filters without zones/allZones", () => {
    expect(
      marketingSegmentFiltersSchema.safeParse({ bank: { gender: "male" } }).success,
    ).toBe(false)
  })

  it("patch allows rename only", () => {
    expect(patchMarketingSegmentSchema.safeParse({ name: "جدید" }).success).toBe(true)
    expect(patchMarketingSegmentSchema.safeParse({}).success).toBe(true)
  })
})
