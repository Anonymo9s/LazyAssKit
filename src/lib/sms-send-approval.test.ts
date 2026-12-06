import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { issueSmsConfirmation } from "./sms-dispatch"
import {
  approvalMatchesSmsConfirmation,
  issueSmsSendApproval,
  SMS_SEND_APPROVAL_TTL_SECONDS,
  smsConfirmationDigest,
  verifySmsSendApproval,
} from "./sms-send-approval"

const TENANT = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const UID = "33333333-3333-4333-8333-333333333333"
const TOKEN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const ROW = "44444444-4444-4444-8444-444444444444"
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0)

const ENV_KEYS = ["SESSION_SECRET"] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

beforeEach(() => {
  process.env.SESSION_SECRET = "test-secret-that-is-long-enough-for-hmac-0123456789"
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
})

function previewToken(actor: "user" | "token" = "token", userId = TOKEN_ID) {
  return issueSmsConfirmation(
    {
      tenantId: TENANT,
      userId,
      actor,
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: [ROW],
      rowDigest: "a".repeat(64),
    },
    NOW,
  ).confirmationToken
}

describe("SMS send human approval", () => {
  it("binds to the exact preview confirmationToken and fails closed on mismatch/expiry/tamper", () => {
    const confirmationToken = previewToken()
    const issued = issueSmsSendApproval(
      { tid: TENANT, uid: UID, confirmationToken },
      NOW,
    )
    const verified = verifySmsSendApproval(issued.confirmationToken, NOW)
    expect(verified.ok).toBe(true)
    if (!verified.ok) throw new Error("approval did not verify")

    expect(
      approvalMatchesSmsConfirmation(verified.payload, { tid: TENANT, confirmationToken }),
    ).toBe(true)
    expect(
      approvalMatchesSmsConfirmation(verified.payload, {
        tid: TENANT,
        confirmationToken: `${confirmationToken}.different`,
      }),
    ).toBe(false)
    expect(
      approvalMatchesSmsConfirmation(verified.payload, { tid: OTHER, confirmationToken }),
    ).toBe(false)
    expect(verified.payload.confirmationSha256).toBe(smsConfirmationDigest(confirmationToken))

    const final = issued.confirmationToken.at(-1)
    const tampered = `${issued.confirmationToken.slice(0, -1)}${final === "A" ? "B" : "A"}`
    expect(verifySmsSendApproval(tampered, NOW)).toEqual({ ok: false, reason: "invalid" })
    expect(
      verifySmsSendApproval(issued.confirmationToken, NOW + SMS_SEND_APPROVAL_TTL_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "expired" })
  })
})
