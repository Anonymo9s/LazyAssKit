import { describe, expect, it } from "vitest"
import {
  audienceSchema,
  audiencesEqual,
  isAudienceReady,
  normalizeAudience,
  parseAudienceSearchParams,
} from "./campaign"

describe("audienceSchema / isAudienceReady (Phase 0 empty-zones=nobody)", () => {
  it("rejects empty zones without allZones", () => {
    expect(audienceSchema.safeParse({}).success).toBe(false)
    expect(audienceSchema.safeParse({ gender: "female" }).success).toBe(false)
    expect(audienceSchema.safeParse({ zones: [] }).success).toBe(false)
    expect(isAudienceReady({})).toBe(false)
    expect(isAudienceReady({ zones: [] })).toBe(false)
  })

  it("accepts explicit allZones", () => {
    const parsed = audienceSchema.safeParse({ gender: "male", allZones: true })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(isAudienceReady(parsed.data)).toBe(true)
  })

  it("accepts selected zones", () => {
    const parsed = audienceSchema.safeParse({ zones: ["سپاهان‌شهر"], ageBand: "30-40" })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(isAudienceReady(parsed.data)).toBe(true)
  })

  it("parseAudienceSearchParams requires allZones=1 or zones", () => {
    expect(parseAudienceSearchParams(new URLSearchParams("gender=female"))).toBeNull()
    expect(parseAudienceSearchParams(new URLSearchParams("allZones=1&gender=female"))).toMatchObject({
      allZones: true,
      gender: "female",
    })
    expect(parseAudienceSearchParams(new URLSearchParams("zones=A,B"))).toMatchObject({
      zones: ["A", "B"],
    })
  })

  it("normalizeAudience / audiencesEqual for snapshot lock", () => {
    expect(
      audiencesEqual(
        normalizeAudience({ zones: ["ب", "الف"], gender: "female" }),
        normalizeAudience({ zones: ["الف", "ب"], gender: "female" }),
      ),
    ).toBe(true)
    expect(
      audiencesEqual(
        normalizeAudience({ allZones: true, gender: "male" }),
        normalizeAudience({ allZones: true, gender: "male", zones: ["x"] }),
      ),
    ).toBe(true)
    expect(
      audiencesEqual(
        normalizeAudience({ zones: ["الف"] }),
        normalizeAudience({ allZones: true }),
      ),
    ).toBe(false)
  })
})
