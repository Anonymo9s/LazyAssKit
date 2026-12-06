import { describe, expect, it } from "vitest"
import {
  isPatientAudienceReady,
  normalizePatientAudience,
  patientAudienceSchema,
} from "./campaign-patients"

describe("patientAudienceSchema (Phase 4)", () => {
  it("accepts age + origin line filters", () => {
    const parsed = patientAudienceSchema.safeParse({
      minAge: 25,
      maxAge: 45,
      originLineIds: ["55555555-5555-4555-8555-555555555555"],
      requireValidPhone: true,
    })
    expect(parsed.success).toBe(true)
    expect(isPatientAudienceReady(parsed.data!)).toBe(true)
  })

  it("normalize sorts id lists", () => {
    const n = normalizePatientAudience({
      serviceLineIds: [
        "66666666-6666-4666-8666-666666666666",
        "55555555-5555-4555-8555-555555555555",
      ],
    })
    expect(n.serviceLineIds?.[0]).toBe("55555555-5555-4555-8555-555555555555")
    expect(n.requireValidPhone).toBe(true)
  })

  it("ready when requireValidPhone alone (all with phone)", () => {
    expect(isPatientAudienceReady({})).toBe(true)
    expect(isPatientAudienceReady({ requireValidPhone: false })).toBe(false)
  })
})
