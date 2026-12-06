import { describe, expect, it } from "vitest"
import { computePaceBudget, queueFingerprint } from "./sms-campaign-dispatch"
import { allowSmsDryDelivery, smsDeliveryDryRun } from "./sms-dry-run"
import { smsPreviewSchema, issueSmsConfirmation, verifySmsConfirmation } from "./sms-dispatch"

describe("queueFingerprint + pace (Phase 2)", () => {
  it("fingerprints ordered ids stably", () => {
    const a = queueFingerprint(["a", "b"])
    const b = queueFingerprint(["a", "b"])
    const c = queueFingerprint(["b", "a"])
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^[a-f0-9]{64}$/)
  })

  it("pace budget resets each minute and waits when exhausted", () => {
    const now = new Date("2026-11-23T10:00:30.000Z")
    const open = computePaceBudget({
      perMinute: 300,
      sentInWindow: 100,
      windowStartedAt: new Date("2026-11-23T10:00:00.000Z"),
      now,
    })
    expect(open.allowed).toBe(200)
    expect(open.waitMs).toBe(0)

    const full = computePaceBudget({
      perMinute: 100,
      sentInWindow: 100,
      windowStartedAt: new Date("2026-11-23T10:00:00.000Z"),
      now,
    })
    expect(full.allowed).toBe(0)
    expect(full.waitMs).toBeGreaterThan(0)
  })
})

describe("dispatchAll preview schema + runAll token", () => {
  it("accepts campaign dispatchAll queued preview", () => {
    expect(
      smsPreviewSchema.safeParse({
        scope: "campaign",
        campaignId: "55555555-5555-4555-8555-555555555555",
        mode: "queued",
        dispatchAll: true,
      }).success,
    ).toBe(true)
  })

  it("issues and verifies runAll confirmation without embedding ids", () => {
    process.env.SESSION_SECRET = "test-secret-that-is-long-enough-for-hmac-0123456789"
    const NOW = Date.UTC(2026, 10, 23, 8, 0, 0)
    const issued = issueSmsConfirmation(
      {
        tenantId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        actor: "user",
        scope: "campaign",
        campaignId: "55555555-5555-4555-8555-555555555555",
        mode: "queued",
        ids: [],
        runAll: true,
        queueFingerprint: "a".repeat(64),
        queueCount: 2500,
        rowDigest: "b".repeat(64),
      },
      NOW,
    )
    const verified = verifySmsConfirmation(issued.confirmationToken, NOW)
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.payload.runAll).toBe(true)
      expect(verified.payload.ids).toEqual([])
      expect(verified.payload.queueCount).toBe(2500)
    }
  })
})

describe("sms dry-run helpers", () => {
  it("SMS_DRY_RUN enables dry delivery", () => {
    const prev = process.env.SMS_DRY_RUN
    process.env.SMS_DRY_RUN = "1"
    expect(smsDeliveryDryRun()).toBe(true)
    expect(allowSmsDryDelivery()).toBe(true)
    if (prev === undefined) delete process.env.SMS_DRY_RUN
    else process.env.SMS_DRY_RUN = prev
  })
})
