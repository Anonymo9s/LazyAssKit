import { describe, expect, it } from "vitest"
import { audienceSchema, audiencesEqual, normalizeAudience } from "./campaign"
import { normalizePatientAudience, patientAudienceSchema } from "./campaign-patients"

describe("Phase 5 suppressions + recent-message exclude", () => {
  it("bank audience carries excludeMessagedWithinDays + respectSuppressions", () => {
    const parsed = audienceSchema.safeParse({
      allZones: true,
      excludeMessagedWithinDays: 30,
      respectSuppressions: true,
    })
    expect(parsed.success).toBe(true)
    const n = normalizeAudience(parsed.data!)
    expect(n.excludeMessagedWithinDays).toBe(30)
    expect(n.respectSuppressions).toBe(true)
  })

  it("patient audience defaults respectSuppressions true", () => {
    const n = normalizePatientAudience(patientAudienceSchema.parse({ minAge: 20 }))
    expect(n.respectSuppressions).toBe(true)
    expect(
      normalizePatientAudience(
        patientAudienceSchema.parse({ minAge: 20, excludeMessagedWithinDays: 14 }),
      ).excludeMessagedWithinDays,
    ).toBe(14)
  })

  it("snapshot equality includes exclude window", () => {
    expect(
      audiencesEqual(
        normalizeAudience({ allZones: true, excludeMessagedWithinDays: 30 }),
        normalizeAudience({ allZones: true, excludeMessagedWithinDays: 7 }),
      ),
    ).toBe(false)
    expect(
      audiencesEqual(
        normalizeAudience({ allZones: true, excludeMessagedWithinDays: 30 }),
        normalizeAudience({ allZones: true, excludeMessagedWithinDays: 30 }),
      ),
    ).toBe(true)
  })
})
