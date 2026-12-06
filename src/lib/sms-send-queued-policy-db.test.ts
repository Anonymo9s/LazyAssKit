/**
 * Real Postgres + real POST /sms/send-queued for SMS policy quiet hours.
 * Runs in CI after migrate (`SMS_POLICY_DB_TEST=local-synthetic-only`).
 * Skipped in plain `npm test` (DB not initialized yet).
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"
import {
  buildSmsDispatchSnapshot,
  issueSmsConfirmation,
  type SmsDispatchStoredRow,
} from "./sms-dispatch"

const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (process.env.SMS_POLICY_DB_TEST !== "local-synthetic-only" || !process.env.APP_DATABASE_URL) {
    return false
  }
  try {
    const url = new URL(adminUrl)
    return url.hostname === "127.0.0.1" && url.port === "55433" && url.pathname === "/vishnu_test"
  } catch {
    return false
  }
})()

const state = vi.hoisted(() => ({ session: null as SessionPayload | null }))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => null }))
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  requireSession: async () => state.session,
}))

const T = randomUUID()
const USER = randomUUID()
const TENANT_CONFIG = {
  sms: {
    service_line: "3000100",
    marketing_line: "2000",
    part_price: { "3000100": 100 },
  },
}

const ENV_KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_DRY_RUN",
  "SMS_TEST_ALLOWLIST",
] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

function tehranAt(hhmm: string): Date {
  return new Date(`2026-06-15T${hhmm}:00+03:30`)
}

describe.skipIf(!enabled)("POST /sms/send-queued — policy quiet hours (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let POST: typeof import("@/app/api/v1/sms/send-queued/route").POST
  let fetchMock: ReturnType<typeof vi.fn>

  const at = (iso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(iso))
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[key]
    }
  })

  beforeAll(async () => {
    process.env.SESSION_SECRET ??= "vishnu-ci-synthetic-only-session-secret-000000000000"
    await admin.connect()
    await admin.query("insert into tenants (id, name, config) values ($1, 'sms policy db', $2::jsonb)", [
      T,
      JSON.stringify(TENANT_CONFIG),
    ])
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role, is_owner) values ($1, $2, 'منشی', '09000000991', 'x', 'management', true)",
      [USER, T],
    )
    state.session = {
      uid: USER,
      tid: T,
      role: "management",
      lineId: null,
      owner: true,
      exp: 9999999999,
    }
    POST = (await import("@/app/api/v1/sms/send-queued/route")).POST
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  async function queueRow(body = "یادآوری آزمایشی سیاست"): Promise<SmsDispatchStoredRow> {
    const id = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
       values ($1, $2, 'manual', '09120000510', $3, '3000100', 'queued', $4)`,
      [id, T, body, USER],
    )
    const { rows } = await admin.query<{
      id: string
      kind: string
      to_phone: string
      body: string
      recall_id: string | null
      campaign_id: string | null
      line_number: string | null
      status: string
      updated_at: Date
    }>(
      `select id, kind, to_phone, body, recall_id, campaign_id, line_number, status, updated_at
       from sms_outbox where id = $1`,
      [id],
    )
    const row = rows[0]!
    return {
      id: row.id,
      kind: row.kind,
      toPhone: row.to_phone,
      body: row.body,
      recallId: row.recall_id,
      campaignId: row.campaign_id,
      lineNumber: row.line_number,
      status: row.status as SmsDispatchStoredRow["status"],
      updatedAt: row.updated_at,
    }
  }

  function enableLiveSendEnv() {
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "test-key"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    delete process.env.SMS_DRY_RUN
  }

  async function callSendQueued(row: SmsDispatchStoredRow) {
    const snapshot = buildSmsDispatchSnapshot([row], "operational", TENANT_CONFIG)
    const { confirmationToken } = issueSmsConfirmation({
      tenantId: T,
      userId: USER,
      actor: "user",
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: [row.id],
      rowDigest: snapshot.digest,
    })
    return POST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken }),
      }),
      {},
    )
  }

  async function rowStatus(id: string) {
    const { rows } = await admin.query<{ status: string; error: string | null }>(
      `select status, error from sms_outbox where id = $1`,
      [id],
    )
    return rows[0]!
  }

  it("S1 route: 23:30 Tehran → quiet-hours reason, stays queued, fetch 0", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const row = await queueRow()
    at(tehranAt("23:30").toISOString())

    const res = await callSendQueued(row)
    const json = (await res.json()) as {
      sent: number
      failed: number
      deferred: number
      remaining: number
      reason?: string
    }

    expect(res.status).toBe(200)
    expect(json.sent).toBe(0)
    expect(json.failed).toBe(0)
    expect(json.deferred).toBe(1)
    expect(json.reason).toContain("ساعت مجاز")
    expect(json.reason).toContain("۸ تا ۲۱")
    expect(json.reason).toContain("صف")

    const stored = await rowStatus(row.id)
    expect(stored.status).toBe("queued")
    expect(stored.error).toContain("ساعت مجاز")
    expect(fetchMock).toHaveBeenCalledTimes(0)

    console.log("S1 route output:", JSON.stringify(json, null, 2), "status=", stored.status)
  })

  it("S2 route: 10:00 Tehran → send succeeds, fetch 1, body unchanged (does not contain لغو۱۱)", async () => {
    enableLiveSendEnv()
    const body = "سلام بیمار مسیر واقعی"
    fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const note = new URLSearchParams(String(init?.body)).get("note_arr") ?? ""
      expect(note).toBe(body)
      expect(note).not.toContain("لغو۱۱")
      return new Response(JSON.stringify({ result: true, list: [77] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const row = await queueRow(body)
    at(tehranAt("10:00").toISOString())

    const res = await callSendQueued(row)
    const json = (await res.json()) as {
      sent: number
      failed: number
      deferred: number
    }

    expect(res.status).toBe(200)
    expect(json.sent).toBe(1)
    expect(json.failed).toBe(0)
    expect(json.deferred).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const stored = await rowStatus(row.id)
    expect(stored.status).toBe("sent")
    expect(stored.error).toBeNull()

    const callArgs = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit?]
    const note = new URLSearchParams(String(callArgs[1]?.body ?? "")).get("note_arr")
    const { rows: bodies } = await admin.query<{ body: string }>(
      `select body from sms_outbox where id = $1`,
      [row.id],
    )
    expect(bodies[0]?.body).toBe(note)
    expect(note).toBe(body)
    console.log("S2 route output:", { ...json, note, fetchCalls: fetchMock.mock.calls.length, status: stored.status })
  })
})
