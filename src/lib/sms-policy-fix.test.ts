/**
 * Fix-brief acceptance: pause copy, UI contracts, no automatic footer, preview/store,
 * per-chunk clock, allowlist display — no automatic sender.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  buildSmsDispatchSnapshot,
  deliverSmsDispatchRows,
  previewSmsBody,
  type SmsDispatchStoredRow,
} from "./sms-dispatch"
import { sendSms, smsSegments } from "./sms"
import {
  encodeQuietPause,
  parseQuietPause,
  quietHoursReason,
  remindSmsResultCopy,
  sendQueuedResultCopy,
  staffFacingSmsError,
} from "./sms-policy"
import { SMS_ALLOWLIST_BLOCKED } from "./sms-providers/guards"

const ENV_KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_TEST_ALLOWLIST",
] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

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

function row(overrides: Partial<SmsDispatchStoredRow> = {}): SmsDispatchStoredRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    kind: "manual",
    toPhone: "09120000510",
    body: "سلام",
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
  process.env.SMS_SENDER = "1000"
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

describe("S2 UI contracts (reminder + send-confirmation)", () => {
  it("remindSmsResultCopy shows queued + reason, never «ارسال شد»", () => {
    const reason = quietHoursReason("operational")
    const copy = remindSmsResultCopy({ status: "queued", reason })
    expect(copy.kind).toBe("queued")
    expect(copy.text).toBe(reason)
    expect(copy.text).not.toContain("ارسال شد")
    expect(remindSmsResultCopy({ status: "sent" }).text).toBe("پیامک یادآوری ارسال شد")
  })

  it("sendQueuedResultCopy shows deferred count + reason (held, not green success shape)", () => {
    const reason = quietHoursReason("operational")
    const copy = sendQueuedResultCopy({ sent: 0, failed: 0, deferred: 2, reason })
    expect(copy.kind).toBe("held")
    expect(copy.text).toContain("۲")
    expect(copy.text).toContain("صف")
    expect(copy.text).toContain(reason)
    expect(sendQueuedResultCopy({ sent: 0, failed: 0 }).kind).toBe("ok")
  })

  it("sendQueuedResultCopy mixed batch shows sent + deferred + reason", () => {
    const reason = quietHoursReason("operational")
    const copy = sendQueuedResultCopy({ sent: 1, failed: 0, deferred: 1, reason })
    expect(copy.kind).toBe("held")
    expect(copy.text).toContain("۱ ارسال شد")
    expect(copy.text).toContain("۱ در صف ماند")
    expect(copy.text).toContain(reason)
    expect(copy.text.indexOf("ارسال شد")).toBeLessThan(copy.text.indexOf("در صف ماند"))
  })
})

describe("honest quiet-hours reason (no automatic sender)", () => {
  it("tells staff to resend manually at morning window", () => {
    const ops = quietHoursReason("operational")
    const mkt = quietHoursReason("marketing")
    expect(ops).toContain("۸ تا ۲۱")
    expect(ops).toContain("۸ صبح")
    expect(ops).toContain("دوباره ارسال را بزنید")
    expect(ops).not.toMatch(/خودکار|اتومات/)
    expect(mkt).toContain("۹ تا ۲۰")
    expect(mkt).toContain("۹ صبح")
    expect(mkt).not.toMatch(/خودکار|اتومات/)
  })
})

describe("S3 no automatic footer + preview equals stored/sent", () => {
  it("ops on service line and marketing line both send raw body (does not contain لغو۱۱)", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ result: true, list: [9] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ops = await sendSms("09120000510", "عملیاتی", "1000", {
      now: tehranAt("10:00"),
      category: "operational",
    })
    expect(ops.ok).toBe(true)
    if (ops.ok) {
      expect(ops.text).toBe("عملیاتی")
      expect(ops.text).not.toContain("لغو۱۱")
    }

    const mkt = await sendSms("09120000510", "بازاریابی", "2000", {
      now: tehranAt("10:00"),
      category: "marketing",
    })
    expect(mkt.ok).toBe(true)
    if (mkt.ok) {
      expect(mkt.text).toBe("بازاریابی")
      expect(mkt.text).not.toContain("لغو۱۱")
    }
  })

  it("69-char preview/segment count equals raw text (no +6 footer chars); stored == sent", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ result: true, list: [1] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const body = "آ".repeat(69)
    const serviceRow = row({ body, lineNumber: "1000", kind: "manual" })
    const preview = previewSmsBody(serviceRow, config)
    expect(preview).toBe(body)
    expect(Array.from(preview).length).toBe(69)
    const previewParts = smsSegments(preview)
    expect(previewParts).toBe(smsSegments(body))

    const snapshot = buildSmsDispatchSnapshot([serviceRow], "operational", config)
    expect(snapshot.parts).toBe(previewParts)

    let storedText: string | null = null
    const result = await deliverSmsDispatchRows(
      snapshot.rows,
      {
        onAccepted: async (_rows, _ids, _fence, texts) => {
          storedText = texts[0] ?? null
        },
        onRejected: async () => undefined,
      },
      { now: tehranAt("10:00") },
    )
    expect(result.sent).toBe(1)
    expect(storedText).toBe(body)
    expect(smsSegments(storedText!)).toBe(previewParts)
    const callArgs = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit?] | undefined
    const note = new URLSearchParams(String(callArgs?.[1]?.body ?? "")).get("note_arr")
    expect(note).toBe(body)
  })

  it("campaign fallback onto service sender also sends raw body (no footer)", async () => {
    const body = "کمپین روی خط خدماتی"
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const note = new URLSearchParams(String(init?.body)).get("note_arr") ?? ""
      expect(note).toBe(body)
      expect(note).not.toContain("لغو۱۱")
      return new Response(JSON.stringify({ result: true, list: [3] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const campaignRow = row({
      body,
      kind: "campaign",
      campaignId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      lineNumber: null,
    })
    process.env.SMS_SENDER = "1000"
    const snapshot = buildSmsDispatchSnapshot([campaignRow], "campaign", config)
    let storedText: string | null = null
    const result = await deliverSmsDispatchRows(
      snapshot.rows,
      {
        onAccepted: async (_rows, _ids, _fence, texts) => {
          storedText = texts[0] ?? null
        },
        onRejected: async () => undefined,
      },
      { now: tehranAt("10:00") },
    )
    expect(result.sent).toBe(1)
    expect(storedText).toBe(body)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("per-chunk quiet-hours clock", () => {
  it("re-evaluates now for a later chunk so a batch cannot slip past 21:00", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ result: true, list: [1] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    )
    vi.stubGlobal("fetch", fetchMock)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(tehranAt("20:59"))
    const rows = [
      row({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", body: "one" }),
      row({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", body: "two" }),
    ]
    const prepared = buildSmsDispatchSnapshot(rows, "operational", config).rows
    let call = 0
    const result = await deliverSmsDispatchRows(prepared, {
      beforeProviderRequest: async () => {
        // Advance wall clock between chunks (after first request's heartbeat).
        if (call > 0) vi.setSystemTime(tehranAt("21:00"))
        call++
        return `f-${call}`
      },
      onAccepted: async () => undefined,
      onRejected: async () => undefined,
      onDeferred: async () => undefined,
    })
    vi.useRealTimers()

    expect(result.sent).toBe(1)
    expect(result.deferred).toBe(1)
    expect(result.failed).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("allowlist display-only translation", () => {
  it("staffFacingSmsError translates blocked by allowlist without changing guards", () => {
    expect(SMS_ALLOWLIST_BLOCKED).toBe("blocked by allowlist")
    expect(staffFacingSmsError(SMS_ALLOWLIST_BLOCKED)).toContain("فهرست مجاز")
    expect(staffFacingSmsError("blocked by allowlist")).toContain("فهرست مجاز")
    expect(staffFacingSmsError("خطای دیگر")).toBe("خطای دیگر")
  })
})

describe("campaign quiet pause marker", () => {
  it("encode/parse pause marker round-trips without claiming finished", () => {
    const reason = quietHoursReason("marketing")
    const encoded = encodeQuietPause("09:00", reason)
    const parsed = parseQuietPause(encoded)
    expect(parsed).toEqual({ resumeAt: "09:00", reason })
    expect(parseQuietPause(null)).toBeNull()
    expect(parseQuietPause("other")).toBeNull()
  })
})
