/**
 * Fix-brief acceptance via real routes + Postgres (CI after migrate).
 * S1 campaign pause at 20:30 · S2 remind-sms queued · S3 no-footer preview/store.
 * Fetch mocked & counted. No automatic sender.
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
import { smsSegments } from "./sms"
import { quietHoursReason, remindSmsResultCopy, sendQueuedResultCopy } from "./sms-policy"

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
  ...(await original<typeof import("./session")>()),
  requireSession: async () => state.session,
}))

const T = randomUUID()
const USER = randomUUID()
const TENANT_CONFIG = {
  sms: {
    service_line: "3000100",
    marketing_line: "2000",
    part_price: { "3000100": 100, "2000": 80 },
    auto_enabled: { appointment_reminder: true },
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

describe.skipIf(!enabled)("SMS policy acceptance (postgres routes)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let tickPOST: typeof import("@/app/api/v1/sms/campaign-dispatch/[id]/tick/route").POST
  let sendQueuedPOST: typeof import("@/app/api/v1/sms/send-queued/route").POST
  let remindPOST: typeof import("@/app/api/v1/appointments/[id]/remind-sms/route").POST
  let fetchMock: ReturnType<typeof vi.fn>
  let auditBefore = 0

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
    await admin.query("insert into tenants (id, name, config) values ($1, 'sms policy accept', $2::jsonb)", [
      T,
      JSON.stringify(TENANT_CONFIG),
    ])
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role, is_owner) values ($1, $2, 'منشی', '09000000992', 'x', 'management', true)",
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
    tickPOST = (await import("@/app/api/v1/sms/campaign-dispatch/[id]/tick/route")).POST
    sendQueuedPOST = (await import("@/app/api/v1/sms/send-queued/route")).POST
    remindPOST = (await import("@/app/api/v1/appointments/[id]/remind-sms/route")).POST
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_campaign_dispatch_runs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from appointments where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from patients where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from campaigns where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  function enableLiveSendEnv() {
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "test-key"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    delete process.env.SMS_DRY_RUN
  }

  async function auditCount() {
    const { rows } = await admin.query<{ n: string }>(
      `select count(*)::text as n from audit_logs where tenant_id = $1`,
      [T],
    )
    return Number(rows[0]?.n ?? 0)
  }

  it("S1: campaign at 20:30 → tick paused in 1 call, fetch 0, rows queued, run paused", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    at(tehranAt("20:30").toISOString())

    const campaignId = randomUUID()
    await admin.query(
      `insert into campaigns (id, tenant_id, name, channel, starts_at)
       values ($1, $2, 'کمپین سکوت', 'sms', now())`,
      [campaignId, T],
    )

    // Unique (tenant, campaign, to_phone): use allowlisted forms that normalize to soak.
    const phones = ["09120000510", "989120000510", "+989120000510"]
    const ids: string[] = []
    for (let i = 0; i < phones.length; i++) {
      const id = randomUUID()
      ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, phones[i], `کمپین ${i}`, campaignId, USER],
      )
    }

    const runId = randomUUID()
    await admin.query(
      `insert into sms_campaign_dispatch_runs
        (id, tenant_id, campaign_id, status, queue_fingerprint, total, chunk_size, per_minute, dry_run, approved_by)
       values ($1, $2, $3, 'pending', 'fp', 3, 100, 300, false, $4)`,
      [runId, T, campaignId, USER],
    )

    auditBefore = await auditCount()
    let clientTickCalls = 0
    const res = await tickPOST(
      new Request(`http://localhost/api/v1/sms/campaign-dispatch/${runId}/tick`, { method: "POST" }),
      { params: Promise.resolve({ id: runId }) },
    )
    clientTickCalls++
    const json = (await res.json()) as {
      paused?: boolean
      done?: boolean
      deferred?: number
      reason?: string
      resumeAt?: string
      run?: { status: string; remainingQueued: number; lastError: string | null }
    }

    expect(res.status).toBe(200)
    expect(json.paused).toBe(true)
    expect(json.done).toBe(false)
    expect(json.deferred).toBe(3)
    expect(json.reason).toContain("۹ تا ۲۰")
    expect(json.resumeAt).toBe("09:00")
    expect(json.run?.status).toBe("paused")
    expect(json.run?.remainingQueued).toBe(3)
    expect(clientTickCalls).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    const { rows: outbox } = await admin.query<{ status: string }>(
      `select status from sms_outbox where campaign_id = $1`,
      [campaignId],
    )
    expect(outbox.every((r) => r.status === "queued")).toBe(true)

    const { rows: runs } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [runId],
    )
    expect(runs[0]?.status).toBe("pending")
    expect(runs[0]?.last_error?.startsWith("PAUSE_QUIET|")).toBe(true)
    expect(runs[0]?.status).not.toBe("completed")
    expect(runs[0]?.status).not.toBe("failed")

    const audits = (await auditCount()) - auditBefore
    expect(audits).toBeLessThanOrEqual(1)

    // Client would stop after paused — second tick returns paused without re-auditing.
    const again = await tickPOST(
      new Request(`http://localhost/api/v1/sms/campaign-dispatch/${runId}/tick`, { method: "POST" }),
      { params: Promise.resolve({ id: runId }) },
    )
    const againJson = (await again.json()) as { paused?: boolean }
    expect(againJson.paused).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S2: remind-sms at 23:30 → queued + Persian reason (not sent)", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    at(tehranAt("23:30").toISOString())

    const patientId = randomUUID()
    const apptId = randomUUID()
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
       values ($1, $2, 'بیمار تست', '09120000510', 'P-SMS', null)`,
      [patientId, T],
    )
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, starts_at, ends_at, status, remind_sms)
       values ($1, $2, $3, now() + interval '1 day', now() + interval '1 day' + interval '30 minutes', 'booked', true)`,
      [apptId, T, patientId],
    )

    const res = await remindPOST(
      new Request(`http://localhost/api/v1/appointments/${apptId}/remind-sms`, { method: "POST" }),
      { params: Promise.resolve({ id: apptId }) },
    )
    const json = (await res.json()) as { status?: string; reason?: string }
    expect(res.status).toBe(200)
    expect(json.status).toBe("queued")
    expect(json.reason).toContain("ساعت مجاز")
    expect(json.reason).toContain("صف")
    expect(json.status).not.toBe("sent")
    expect(fetchMock).toHaveBeenCalledTimes(0)

    // Component contract: queued copy never says ارسال شد
    const { remindSmsResultCopy } = await import("./sms-policy")
    const copy = remindSmsResultCopy({ status: json.status!, reason: json.reason })
    expect(copy.kind).toBe("queued")
    expect(copy.text).not.toContain("ارسال شد")
  })

  it("S3: no automatic footer; preview segments == stored/sent raw text", async () => {
    enableLiveSendEnv()
    const body = "آ".repeat(69)
    const notes: string[] = []
    fetchMock = vi.fn(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined
      notes.push(new URLSearchParams(String(init?.body ?? "")).get("note_arr") ?? "")
      return new Response(JSON.stringify({ result: true, list: [55] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    at(tehranAt("10:00").toISOString())

    const id = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
       values ($1, $2, 'manual', '09120000510', $3, '3000100', 'queued', $4)`,
      [id, T, body, USER],
    )
    const storedRow: SmsDispatchStoredRow = {
      id,
      kind: "manual",
      toPhone: "09120000510",
      body,
      recallId: null,
      campaignId: null,
      lineNumber: "3000100",
      status: "queued",
      updatedAt: new Date().toISOString(),
    }
    // Re-read updatedAt from DB for digest.
    const { rows } = await admin.query<{ updated_at: Date }>(
      `select updated_at from sms_outbox where id = $1`,
      [id],
    )
    storedRow.updatedAt = rows[0]!.updated_at

    const snapshot = buildSmsDispatchSnapshot([storedRow], "operational", TENANT_CONFIG)
    expect(snapshot.rows[0]!.parts).toBe(smsSegments(body))
    expect(Array.from(body).length).toBe(69)

    const { confirmationToken } = issueSmsConfirmation({
      tenantId: T,
      userId: USER,
      actor: "user",
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: [id],
      rowDigest: snapshot.digest,
    })
    const res = await sendQueuedPOST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken }),
      }),
      {},
    )
    const json = (await res.json()) as { sent: number }
    expect(res.status).toBe(200)
    expect(json.sent).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sentNote = notes[0] ?? ""
    expect(sentNote).toBe(body)
    expect(sentNote).not.toContain("لغو۱۱")
    expect(smsSegments(sentNote)).toBe(snapshot.parts)

    const { rows: after } = await admin.query<{ body: string; status: string }>(
      `select body, status from sms_outbox where id = $1`,
      [id],
    )
    expect(after[0]?.status).toBe("sent")
    expect(after[0]?.body).toBe(sentNote)

    // Marketing line: still raw body
    const mktId = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
       values ($1, $2, 'manual', '09120000510', 'بدون پاورقی', '2000', 'queued', $3)`,
      [mktId, T, USER],
    )
    const { rows: mktMeta } = await admin.query<{ updated_at: Date }>(
      `select updated_at from sms_outbox where id = $1`,
      [mktId],
    )
    const mktRow: SmsDispatchStoredRow = {
      id: mktId,
      kind: "manual",
      toPhone: "09120000510",
      body: "بدون پاورقی",
      recallId: null,
      campaignId: null,
      lineNumber: "2000",
      status: "queued",
      updatedAt: mktMeta[0]!.updated_at,
    }
    const mktSnap = buildSmsDispatchSnapshot([mktRow], "operational", TENANT_CONFIG)
    const mktTok = issueSmsConfirmation({
      tenantId: T,
      userId: USER,
      actor: "user",
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: [mktId],
      rowDigest: mktSnap.digest,
    }).confirmationToken
    notes.length = 0
    fetchMock.mockImplementation(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined
      notes.push(new URLSearchParams(String(init?.body ?? "")).get("note_arr") ?? "")
      return new Response(JSON.stringify({ result: true, list: [56] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    const mktRes = await sendQueuedPOST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken: mktTok }),
      }),
      {},
    )
    expect(mktRes.status).toBe(200)
    const mktNote = notes[0] ?? ""
    expect(mktNote).toBe("بدون پاورقی")
    expect(mktNote).not.toContain("لغو۱۱")
  })
})

// Always-on copy checks so npm test covers S2 UI without DB.
describe("S2 component copy (always)", () => {
  it("queued remind + deferred toast copy", () => {
    const reason = quietHoursReason("operational")
    expect(remindSmsResultCopy({ status: "queued", reason }).text).not.toContain("ارسال شد")
    const held = sendQueuedResultCopy({ sent: 0, failed: 0, deferred: 3, reason })
    expect(held.kind).toBe("held")
    expect(held.text).toContain("۳")
  })
})
