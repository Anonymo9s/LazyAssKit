import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { buildSmsDispatchSnapshot, deliverSmsDispatchRows, type SmsDispatchStoredRow } from "./sms-dispatch"
import { sendSms } from "./sms"
import { toMobile } from "./digits"

const ENV_KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_TEST_ALLOWLIST",
] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

const ROW_ID = "33333333-3333-4333-8333-333333333333"
const config = {
  sms: {
    service_line: "1000",
    marketing_line: "2000",
    part_price: { "1000": 120, "2000": 80 },
  },
}

function tehranAt(hhmm: string): Date {
  return new Date(`2026-06-15T${hhmm}:00+03:30`)
}

function operationalRow(overrides: Partial<SmsDispatchStoredRow> = {}): SmsDispatchStoredRow {
  return {
    id: ROW_ID,
    kind: "appointment_reminder",
    toPhone: "09120000510",
    body: "یادآوری نوبت آزمایشی",
    recallId: null,
    campaignId: null,
    lineNumber: "1000",
    status: "queued",
    updatedAt: "2026-06-15T06:00:00.000Z",
    ...overrides,
  }
}

beforeEach(() => {
  process.env.SMS_PROVIDER = "ssmss"
  process.env.SMS_API_KEY = "test-key"
  process.env.SMS_SENDER = "3000100"
  process.env.SMS_SEND_ENABLED = "true"
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
})

describe("S1 quiet hours via send-queued delivery path", () => {
  it("at 23:30 Tehran: quiet-hours reason, row stays queued, fetch 0", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const prepared = buildSmsDispatchSnapshot([operationalRow()], "operational", config).rows
    let restoredStatus: string | null = null
    let reason: string | null = null

    const result = await deliverSmsDispatchRows(
      prepared,
      {
        onAccepted: async () => undefined,
        onRejected: async () => {
          restoredStatus = "failed"
        },
        onDeferred: async (_rows, error) => {
          restoredStatus = "queued"
          reason = error
        },
      },
      { now: tehranAt("23:30") },
    )

    // Same shape send-queued returns to the client for a quiet-hours hold.
    const sendQueuedShape = {
      sent: result.sent,
      failed: result.failed,
      deferred: result.deferred,
      remaining: 1,
      reason,
    }
    expect(sendQueuedShape).toMatchObject({
      sent: 0,
      failed: 0,
      deferred: 1,
      remaining: 1,
    })
    expect(sendQueuedShape.reason).toContain("ساعت مجاز")
    expect(sendQueuedShape.reason).toContain("صف")
    expect(restoredStatus).toBe("queued")
    expect(fetchMock).toHaveBeenCalledTimes(0)

    console.log("S1 output:", JSON.stringify(sendQueuedShape, null, 2))
  })
})

describe("S2 service-line send at 10:00 Tehran (no footer)", () => {
  it("text to 09120000510 equals original body exactly; fetch called once (does not contain لغو۱۱)", async () => {
    const body = "سلام، فردا ساعت ۱۰ نوبت دارید"
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const note = new URLSearchParams(String(init?.body)).get("note_arr") ?? ""
      expect(note).toBe(body)
      expect(note).not.toContain("لغو۱۱")
      return new Response(JSON.stringify({ result: true, list: [42] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const send = await sendSms("09120000510", body, "1000", {
      now: tehranAt("10:00"),
      category: "operational",
    })
    expect(send.ok).toBe(true)
    if (send.ok) {
      expect(send.providerMessageId).toBe("42")
      expect(send.text).toBe(body)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const callArgs = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit?]
    const note = new URLSearchParams(String(callArgs[1]?.body ?? "")).get("note_arr")
    console.log("S2 output:", { ok: send.ok, note, fetchCalls: fetchMock.mock.calls.length })
  })
})

describe("S3 property: only soak number reaches fetch", () => {
  it("1000 random Iranian mobiles never reach fetch except 09120000510", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ result: true, list: [1] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const soak = "09120000510"
    let otherAttempts = 0
    let soakAttempts = 0

    for (let i = 0; i < 1000; i++) {
      const n = 9000000000 + Math.floor(Math.random() * 999_999_999)
      const mobile = `0${String(n).slice(0, 10)}`
      if (toMobile(mobile) === soak) {
        soakAttempts++
        await sendSms(mobile, "x", null, {
          now: tehranAt("10:00"),
          category: "operational",
        })
        continue
      }
      otherAttempts++
      const result = await sendSms(mobile, "x", null, {
        now: tehranAt("10:00"),
        category: "operational",
      })
      expect(result.ok).toBe(false)
    }

    // Explicit soak control: may reach fetch.
    await sendSms(soak, "soak", null, {
      now: tehranAt("10:00"),
      category: "operational",
    })

    for (const call of fetchMock.mock.calls as unknown as Array<[unknown, RequestInit?]>) {
      const body = String(call[1]?.body ?? "")
      expect(body).toContain(`receiver_number=${soak}`)
      expect(body).not.toMatch(/receiver_number=091(?!20000510)/)
    }

    expect(otherAttempts).toBeGreaterThan(900)
    expect(fetchMock.mock.calls.length).toBe(1 + soakAttempts)
    console.log("S3 output:", {
      otherAttempts,
      soakAttempts,
      fetchCalls: fetchMock.mock.calls.length,
    })
  })
})
