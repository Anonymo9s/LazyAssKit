import { describe, expect, it } from "vitest"

import { isClaimExpired, SMS_ANALYSIS_CLAIM_TTL_MS } from "./sms-analysis"

describe("sms analysis claim TTL", () => {
  it("claim تازه‌تر از TTL منقضی نیست", () => {
    const now = new Date("2026-11-16T12:00:00.000Z")
    expect(isClaimExpired(new Date(now.getTime() - SMS_ANALYSIS_CLAIM_TTL_MS + 1_000), now)).toBe(false)
  })

  it("claim برابر یا قدیمی‌تر از TTL منقضی است", () => {
    const now = new Date("2026-11-16T12:00:00.000Z")
    expect(isClaimExpired(new Date(now.getTime() - SMS_ANALYSIS_CLAIM_TTL_MS), now)).toBe(true)
    expect(isClaimExpired(new Date(now.getTime() - SMS_ANALYSIS_CLAIM_TTL_MS - 1), now)).toBe(true)
  })

  it("بدون claimedAt منقضی نیست", () => {
    expect(isClaimExpired(null)).toBe(false)
    expect(isClaimExpired(undefined)).toBe(false)
  })
})
