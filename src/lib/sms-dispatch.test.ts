import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  buildSmsDispatchSnapshot,
  canDispatchSms,
  confirmationMatchesContext,
  deliverSmsDispatchRows,
  issueSmsConfirmation,
  signedRowsMatch,
  SMS_DISPATCH_TTL_SECONDS,
  smsPreviewSchema,
  smsSendConfirmationSchema,
  validateSmsDispatchSnapshot,
  verifySmsConfirmation,
  type SmsDispatchStoredRow,
} from "./sms-dispatch"

const TENANT_ID = "11111111-1111-4111-8111-111111111111"
const USER_ID = "22222222-2222-4222-8222-222222222222"
const ROW_ID = "33333333-3333-4333-8333-333333333333"
const ROW_ID_2 = "44444444-4444-4444-8444-444444444444"
const CAMPAIGN_ID = "55555555-5555-4555-8555-555555555555"
const NOW = Date.UTC(2026, 8, 18, 8, 0, 0)
const ENV_KEYS = ["SESSION_SECRET", "SMS_PROVIDER", "SMS_API_KEY", "SMS_SENDER", "SMS_SEND_ENABLED", "SMS_TEST_ALLOWLIST"] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

const config = {
  sms: {
    service_line: "1000",
    marketing_line: "2000",
    part_price: { "1000": 120, "2000": 80 },
  },
}

const row = (overrides: Partial<SmsDispatchStoredRow> = {}): SmsDispatchStoredRow => ({
  id: ROW_ID,
  kind: "recall",
  toPhone: "09120000000",
  body: "پیام آزمایشی",
  recallId: "66666666-6666-4666-8666-666666666666",
  campaignId: null,
  lineNumber: null,
  status: "queued",
  updatedAt: "2026-09-18T07:59:00.000Z",
  ...overrides,
})

beforeEach(() => {
  process.env.SESSION_SECRET = "test-secret-that-is-long-enough-for-hmac-0123456789"
  process.env.SMS_PROVIDER = undefined
  process.env.SMS_API_KEY = undefined
  process.env.SMS_SENDER = "9000"
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
})

function confirmationFor(rows: SmsDispatchStoredRow[] = [row()]) {
  const snapshot = buildSmsDispatchSnapshot(rows, "operational", config)
  return issueSmsConfirmation(
    {
      tenantId: TENANT_ID,
      userId: USER_ID,
      actor: "user",
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: rows.map((item) => item.id),
      rowDigest: snapshot.digest,
    },
    NOW,
  )
}

describe("SMS dispatch request contract", () => {
  it("requires explicit bounded failed IDs for retry and rejects legacy send bodies", () => {
    expect(smsPreviewSchema.safeParse({ scope: "operational", mode: "retry" }).success).toBe(false)
    expect(
      smsPreviewSchema.safeParse({ scope: "operational", mode: "queued", ids: [ROW_ID] }).success,
    ).toBe(false)
    expect(
      smsPreviewSchema.safeParse({ scope: "campaign", mode: "queued" }).success,
    ).toBe(false)
    expect(
      smsPreviewSchema.safeParse({
        scope: "operational",
        mode: "retry",
        ids: Array.from(
          { length: 51 },
          (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        ),
      }).success,
    ).toBe(false)
    expect(
      smsPreviewSchema.safeParse({
        scope: "campaign",
        campaignId: CAMPAIGN_ID,
        mode: "retry",
        ids: [ROW_ID, ROW_ID],
      }).success,
    ).toBe(false)

    expect(smsSendConfirmationSchema.safeParse({}).success).toBe(false)
    expect(smsSendConfirmationSchema.safeParse({ confirmationToken: "x", ids: [ROW_ID] }).success).toBe(
      false,
    )
  })

  it("allows only the human roles assigned to each scope", () => {
    expect(canDispatchSms({ uid: USER_ID, role: "management" }, "operational")).toBe(true)
    expect(canDispatchSms({ uid: USER_ID, role: "management" }, "campaign")).toBe(true)
    expect(canDispatchSms({ uid: USER_ID, role: "secretary" }, "operational")).toBe(true)
    expect(canDispatchSms({ uid: USER_ID, role: "secretary" }, "campaign")).toBe(false)
    expect(canDispatchSms({ uid: USER_ID, role: "sales" }, "campaign")).toBe(true)
    expect(canDispatchSms({ uid: USER_ID, role: "sales" }, "operational")).toBe(false)
    expect(canDispatchSms({ uid: USER_ID, role: "line" }, "operational")).toBe(false)
    expect(canDispatchSms({ uid: null, role: "management" }, "operational")).toBe(false)
    // توکنِ `baryon` (GrokBot) فقط با شناسهٔ توکن و نقشِ مدیریت
    expect(canDispatchSms({ uid: null, role: "management" }, "campaign", USER_ID)).toBe(true)
    expect(canDispatchSms({ uid: null, role: "secretary" }, "operational", USER_ID)).toBe(false)
  })
})

describe("SMS confirmation token", () => {
  it("fails closed on tampering and expiry and binds tenant, user, and scope", () => {
    const issued = confirmationFor()
    const verified = verifySmsConfirmation(issued.confirmationToken, NOW)
    expect(verified.ok).toBe(true)
    if (!verified.ok) throw new Error("confirmation did not verify")

    expect(
      confirmationMatchesContext(verified.payload, {
        tenantId: TENANT_ID,
        userId: USER_ID,
        actor: "user",
        scope: "operational",
      }),
    ).toBe(true)
    expect(
      confirmationMatchesContext(verified.payload, {
        tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        userId: USER_ID,
        actor: "user",
      }),
    ).toBe(false)
    expect(
      confirmationMatchesContext(verified.payload, {
        tenantId: TENANT_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        actor: "user",
      }),
    ).toBe(false)
    expect(
      confirmationMatchesContext(verified.payload, {
        tenantId: TENANT_ID,
        userId: USER_ID,
        actor: "user",
        scope: "campaign",
      }),
    ).toBe(false)
    // همان شناسه ولی از نوعِ توکن: تأییدِ انسان به توکن منتقل نمی‌شود
    expect(
      confirmationMatchesContext(verified.payload, { tenantId: TENANT_ID, userId: USER_ID, actor: "token" }),
    ).toBe(false)

    const final = issued.confirmationToken.at(-1)
    const tampered = `${issued.confirmationToken.slice(0, -1)}${final === "A" ? "B" : "A"}`
    expect(verifySmsConfirmation(tampered, NOW)).toEqual({ ok: false, reason: "invalid" })
    expect(
      verifySmsConfirmation(issued.confirmationToken, NOW + SMS_DISPATCH_TTL_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "expired" })
  })

  it("does not place recipient or body data in the signed payload", () => {
    const issued = confirmationFor()
    const encodedBody = issued.confirmationToken.split(".")[0]
    const decodedBody = Buffer.from(encodedBody, "base64url").toString("utf8")
    expect(decodedBody).not.toContain(row().toPhone)
    expect(decodedBody).not.toContain(row().body)
    expect(decodedBody).toContain(ROW_ID)
  })
})

describe("SMS confirmation snapshot", () => {
  it("uses the enqueue-time sender, falling back only to historical SMS_SENDER", () => {
    process.env.SMS_SENDER = "9000"
    const snapshot = buildSmsDispatchSnapshot(
      [row(), row({ id: ROW_ID_2, lineNumber: "7777" })],
      "operational",
      config,
    )
    expect(snapshot.rows.map((item) => item.sender)).toEqual(["9000", "7777"])
    expect(snapshot.rows[0].sender).not.toBe(config.sms.service_line)
  })

  it("requires the exact signed IDs in order and never accepts replacements", () => {
    const rows = [row(), row({ id: ROW_ID_2 })]
    const payload = confirmationFor(rows).payload
    expect(signedRowsMatch(payload, rows)).toBe(true)
    expect(signedRowsMatch(payload, [...rows].reverse())).toBe(false)
    expect(signedRowsMatch(payload, [rows[0], row({ id: CAMPAIGN_ID })])).toBe(false)
    expect(signedRowsMatch(payload, [rows[0]])).toBe(false)
  })

  it("invalidates stale row contents, status, timestamp, or tenant SMS configuration", () => {
    const current = row()
    const payload = confirmationFor([current]).payload
    expect(validateSmsDispatchSnapshot(payload, [current], config)).not.toBeNull()
    expect(validateSmsDispatchSnapshot(payload, [row({ body: "متن تازه" })], config)).toBeNull()
    expect(validateSmsDispatchSnapshot(payload, [row({ status: "sending" })], config)).toBeNull()
    expect(
      validateSmsDispatchSnapshot(
        payload,
        [row({ updatedAt: "2026-09-18T08:00:00.000Z" })],
        config,
      ),
    ).toBeNull()
    expect(
      validateSmsDispatchSnapshot(payload, [current], {
        sms: { ...config.sms, part_price: { "1000": 121, "2000": 80 } },
      }),
    ).toBeNull()
  })

  it("returns null cost and counts every unpriced segment", () => {
    const snapshot = buildSmsDispatchSnapshot(
      [
        row({ body: "الف", lineNumber: "1000" }),
        row({ id: ROW_ID_2, body: "ب".repeat(71), lineNumber: "3000" }),
      ],
      "operational",
      config,
    )
    expect(snapshot.parts).toBe(3)
    expect(snapshot.estimatedRials).toBeNull()
    expect(snapshot.unknownPriceCount).toBe(2)
  })
})

describe("provider boundary", () => {
  it("heartbeats every exact remaining signed ID before each provider request", async () => {
    const prepared = buildSmsDispatchSnapshot(
      [row({ lineNumber: "1000" }), row({ id: ROW_ID_2, lineNumber: "1000" })],
      "operational",
      config,
    ).rows
    const heartbeats: string[][] = []
    const finalized: string[] = []
    let fence = 0

    await expect(
      deliverSmsDispatchRows(prepared, {
        beforeProviderRequest: async (remaining) => {
          heartbeats.push(remaining.map((item) => item.id))
          fence++
          return `fence-${fence}`
        },
        sendSingle: async () => ({ ok: true, providerMessageId: "provider-1" }),
        onAccepted: async (_rows, _ids, requestFence) => {
          finalized.push(String(requestFence))
        },
        onRejected: async () => undefined,
      }),
    ).resolves.toEqual({ sent: 2, failed: 0, deferred: 0, lastDeferredReason: null })

    expect(heartbeats).toEqual([[ROW_ID, ROW_ID_2], [ROW_ID_2]])
    expect(finalized).toEqual(["fence-1", "fence-2"])
  })

  it("fails closed through mocked fetch without finalizing an accepted send", async () => {
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "test-api-key"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: false, error: "provider rejected" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const onAccepted = vi.fn(async () => undefined)
    const onRejected = vi.fn(async () => undefined)

    // Must use hard-allowlisted mobile so the request reaches the provider mock.
    const prepared = buildSmsDispatchSnapshot(
      [row({ toPhone: "09120000510" })],
      "operational",
      config,
    ).rows
    await expect(
      deliverSmsDispatchRows(prepared, { onAccepted, onRejected }, { now: new Date("2026-06-15T10:00:00+03:30") }),
    ).resolves.toEqual({
      sent: 0,
      failed: 1,
      deferred: 0,
      lastDeferredReason: null,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onRejected).toHaveBeenCalledTimes(1)
  })

  it("blocks non-allowlisted dispatch phones before provider HTTP", async () => {
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "test-api-key"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const onAccepted = vi.fn(async () => undefined)
    const onRejected = vi.fn(async () => undefined)
    const prepared = buildSmsDispatchSnapshot([row({ toPhone: "09120000000" })], "operational", config).rows
    await expect(
      deliverSmsDispatchRows(prepared, { onAccepted, onRejected }, { now: new Date("2026-06-15T10:00:00+03:30") }),
    ).resolves.toEqual({
      sent: 0,
      failed: 1,
      deferred: 0,
      lastDeferredReason: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onRejected).toHaveBeenCalledTimes(1)
  })

  it("awaits the single accepted-row finalizer so status/event transaction errors stay visible", async () => {
    const prepared = buildSmsDispatchSnapshot([row()], "operational", config).rows
    const failure = new Error("recall event transaction rolled back")
    await expect(
      deliverSmsDispatchRows(prepared, {
        sendSingle: async () => ({ ok: true, providerMessageId: "provider-1" }),
        onAccepted: async () => {
          throw failure
        },
        onRejected: async () => undefined,
      }),
    ).rejects.toBe(failure)
  })

  it("fails legacy payment_receipt without provider HTTP", async () => {
    const { RETIRED_SMS_KIND_ERROR } = await import("./sms-kinds")
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "test-api-key"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const prepared = buildSmsDispatchSnapshot(
      [row({ kind: "payment_receipt", lineNumber: "1000" })],
      "operational",
      config,
    ).rows
    const onRejected = vi.fn(async () => undefined)
    await expect(
      deliverSmsDispatchRows(prepared, {
        onAccepted: async () => undefined,
        onRejected,
      }, { now: new Date("2026-06-15T10:00:00+03:30") }),
    ).resolves.toEqual({
      sent: 0,
      failed: 1,
      deferred: 0,
      lastDeferredReason: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onRejected).toHaveBeenCalledWith(
      expect.any(Array),
      RETIRED_SMS_KIND_ERROR,
      undefined,
    )
  })
})
