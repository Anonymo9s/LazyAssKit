/**
 * #89 leftover: orphan paused campaign runs from an earlier Tehran day.
 * Real Postgres + routes. Fetch mocked & counted. No real SMS.
 */
import { createHash, randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"
import { issueSmsConfirmation } from "./sms-dispatch"
import { encodeQuietPause, quietHoursReason } from "./sms-policy"
import {
  estimateQueuedCampaignCost,
  queueFingerprint,
  SUPERSEDED_STALE_USER_MESSAGE,
} from "./sms-campaign-dispatch"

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

const YESTERDAY_PAUSE = "2026-06-14T20:05:00+03:30"
const TODAY_MORNING = "2026-06-15T09:30:00+03:30"
const TODAY_PAUSE = "2026-06-15T08:50:00+03:30"
const TODAY_START = "2026-06-15T09:10:00+03:30"

describe.skipIf(!enabled)("stale paused campaign runs (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let sendQueuedPOST: typeof import("@/app/api/v1/sms/send-queued/route").POST
  let tickPOST: typeof import("@/app/api/v1/sms/campaign-dispatch/[id]/tick/route").POST
  let listActiveDispatchRuns: typeof import("./sms-campaign-dispatch").listActiveDispatchRuns
  let getDispatchRun: typeof import("./sms-campaign-dispatch").getDispatchRun
  let withTenant: typeof import("@/db").withTenant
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
    await admin.query("insert into tenants (id, name, config) values ($1, 'stale pause', $2::jsonb)", [
      T,
      JSON.stringify(TENANT_CONFIG),
    ])
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role, is_owner) values ($1, $2, 'منشی', '09000000993', 'x', 'management', true)",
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
    sendQueuedPOST = (await import("@/app/api/v1/sms/send-queued/route")).POST
    tickPOST = (await import("@/app/api/v1/sms/campaign-dispatch/[id]/tick/route")).POST
    ;({ listActiveDispatchRuns, getDispatchRun } = await import("./sms-campaign-dispatch"))
    ;({ withTenant } = await import("@/db"))
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_campaign_dispatch_runs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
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

  async function insertCampaign(name: string): Promise<string> {
    const id = randomUUID()
    await admin.query(
      `insert into campaigns (id, tenant_id, name, channel, starts_at)
       values ($1, $2, $3, 'sms', now())`,
      [id, T, name],
    )
    return id
  }

  async function wipeCampaignData() {
    await admin.query("delete from audit_logs where tenant_id = $1", [T])
    await admin.query("delete from sms_campaign_dispatch_runs where tenant_id = $1", [T])
    await admin.query("delete from sms_outbox where tenant_id = $1", [T])
    await admin.query("delete from campaigns where tenant_id = $1", [T])
  }

  async function insertPausedRun(input: {
    campaignId: string
    total: number
    pausedAt: string
  }): Promise<string> {
    const runId = randomUUID()
    const lastError = encodeQuietPause("09:00", quietHoursReason("marketing"))
    await admin.query(
      `insert into sms_campaign_dispatch_runs
        (id, tenant_id, campaign_id, status, queue_fingerprint, total, chunk_size, per_minute,
         dry_run, approved_by, last_error, created_at, updated_at)
       values ($1, $2, $3, 'pending', 'fp', $4, 100, 300, false, $5, $6, $7::timestamptz, $7::timestamptz)`,
      [runId, T, input.campaignId, input.total, USER, lastError, input.pausedAt],
    )
    return runId
  }

  async function startRunAll(campaignId: string) {
    const { rows: ordered } = await admin.query<{ id: string }>(
      `select id::text as id from sms_outbox
       where tenant_id = $1 and campaign_id = $2 and status = 'queued'
       order by created_at, id`,
      [T, campaignId],
    )
    const ids = ordered.map((r) => r.id)
    const fingerprint = queueFingerprint(ids)
    const cost = await withTenant(T, (tx) => estimateQueuedCampaignCost(tx, campaignId, TENANT_CONFIG))
    const rowDigest = createHash("sha256")
      .update(JSON.stringify({ fingerprint, count: ids.length, cost }))
      .digest("hex")
    const issued = issueSmsConfirmation({
      tenantId: T,
      userId: USER,
      actor: "user",
      scope: "campaign",
      campaignId,
      mode: "queued",
      ids: [],
      runAll: true,
      queueFingerprint: fingerprint,
      queueCount: ids.length,
      rowDigest,
    })
    const res = await sendQueuedPOST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken: issued.confirmationToken }),
      }),
      {},
    )
    const json = (await res.json()) as { dispatchRunId?: string; error?: string }
    return { res, json }
  }

  async function activeRunIds(): Promise<string[]> {
    return withTenant(T, (tx) => listActiveDispatchRuns(tx).then((rows) => rows.map((r) => r.id)))
  }

  async function auditSupersedeCount(runId: string): Promise<number> {
    const { rows } = await admin.query<{ n: string }>(
      `select count(*)::text as n from audit_logs
       where tenant_id = $1 and entity = 'sms_campaign_dispatch_run' and entity_id = $2
         and diff::text like '%superseded_stale%'`,
      [T, runId],
    )
    return Number(rows[0]?.n ?? 0)
  }

  it("S1: yesterday quiet-pause run closes when today's R2 starts; rows canceled, never sent", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const c1 = await insertCampaign("کمپین دیشب")
    const c2 = await insertCampaign("کمپین امروز")
    const r1Ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const id = randomUUID()
      r1Ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `0912000051${i}`, `دیشب ${i}`, c1, USER],
      )
    }
    const r1 = await insertPausedRun({ campaignId: c1, total: 5, pausedAt: YESTERDAY_PAUSE })

    const r2Ids: string[] = []
    for (let i = 0; i < 2; i++) {
      const id = randomUUID()
      r2Ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `0912000052${i}`, `امروز ${i}`, c2, USER],
      )
    }

    at(TODAY_MORNING)
    const started = await startRunAll(c2)
    expect(started.res.status).toBe(200)
    expect(started.json.dispatchRunId).toBeTruthy()
    const r2 = started.json.dispatchRunId!

    const { rows: r1Db } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [r1],
    )
    expect(r1Db[0]?.status).toBe("cancelled")
    expect(r1Db[0]?.last_error).toBe("superseded_stale")

    const { rows: out1 } = await admin.query<{ status: string; error: string | null }>(
      `select status, error from sms_outbox where campaign_id = $1 order by created_at`,
      [c1],
    )
    expect(out1).toHaveLength(5)
    expect(out1.every((r) => r.status === "failed" && r.error === "superseded_stale")).toBe(true)
    expect(r1Ids).toHaveLength(5)
    expect(r2Ids).toHaveLength(2)

    const active = await activeRunIds()
    expect(active).toEqual([r2])
    expect(active).not.toContain(r1)

    const publicR1 = await withTenant(T, (tx) => getDispatchRun(tx, r1))
    expect(publicR1?.status).toBe("cancelled")
    expect(publicR1?.lastError).toBe("بسته‌شده — منقضی")

    const tick = await tickPOST(
      new Request(`http://localhost/api/v1/sms/campaign-dispatch/${r1}/tick`, { method: "POST" }),
      { params: Promise.resolve({ id: r1 }) },
    )
    const tickJson = (await tick.json()) as { done?: boolean; paused?: boolean }
    expect(tick.status).toBe(200)
    expect(tickJson.done).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S2: same-Tehran-day pause stays held; empty-stale start matches prior list behaviour", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const c3 = await insertCampaign("کمپین صبح")
    const c4 = await insertCampaign("کمپین بعد")
    const r3Ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const id = randomUUID()
      r3Ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `0912000053${i}`, `صبح ${i}`, c3, USER],
      )
    }
    const r3 = await insertPausedRun({ campaignId: c3, total: 3, pausedAt: TODAY_PAUSE })

    const before = await activeRunIds()
    expect(before).toContain(r3)

    const r4Ids: string[] = []
    for (let i = 0; i < 1; i++) {
      const id = randomUUID()
      r4Ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `0912000054${i}`, `بعد ${i}`, c4, USER],
      )
    }

    at(TODAY_START)
    const started = await startRunAll(c4)
    expect(started.res.status).toBe(200)
    const r4 = started.json.dispatchRunId!
    expect(r3Ids).toHaveLength(3)
    expect(r4Ids).toHaveLength(1)

    const { rows: r3Db } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [r3],
    )
    expect(r3Db[0]?.status).toBe("pending")
    expect(r3Db[0]?.last_error?.startsWith("PAUSE_QUIET|")).toBe(true)

    const { rows: out3 } = await admin.query<{ status: string }>(
      `select status from sms_outbox where campaign_id = $1`,
      [c3],
    )
    expect(out3.every((r) => r.status === "queued")).toBe(true)

    const active = await activeRunIds()
    expect(active).toEqual(expect.arrayContaining([r3, r4]))
    expect(active).toHaveLength(before.length + 1)

    // No stale runs case: start with only today's campaign already covered by R4 above.
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S3: idempotent + concurrent starts close R1 once; canceled row count stays 5", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const cStale = await insertCampaign("کمپین مسابقه")
    const r1Ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const id = randomUUID()
      r1Ids.push(id)
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `0912000060${i}`, `مسابقه ${i}`, cStale, USER],
      )
    }
    const r1 = await insertPausedRun({ campaignId: cStale, total: 5, pausedAt: YESTERDAY_PAUSE })

    async function freshCampaignStart(tag: string) {
      const c = await insertCampaign(`کمپین ${tag}`)
      const id = randomUUID()
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [id, T, `091200007${tag.slice(-1)}0`, `تگ ${tag}`, c, USER],
      )
      return startRunAll(c)
    }

    at(TODAY_MORNING)
    const [a, b] = await Promise.all([freshCampaignStart("A"), freshCampaignStart("B")])
    expect(a.res.status).toBe(200)
    expect(b.res.status).toBe(200)
    expect(a.json.dispatchRunId).toBeTruthy()
    expect(b.json.dispatchRunId).toBeTruthy()
    expect(a.json.dispatchRunId).not.toBe(b.json.dispatchRunId)

    const later = await freshCampaignStart("C")
    expect(later.res.status).toBe(200)

    const { rows: r1Db } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [r1],
    )
    expect(r1Db[0]?.status).toBe("cancelled")
    expect(r1Db[0]?.last_error).toBe("superseded_stale")

    const { rows: canceled } = await admin.query<{ n: string }>(
      `select count(*)::text as n from sms_outbox
       where campaign_id = $1 and status = 'failed' and error = 'superseded_stale'`,
      [cStale],
    )
    expect(Number(canceled[0]?.n)).toBe(5)

    expect(await auditSupersedeCount(r1)).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("E2-S1: morning tick never resumes yesterday pause — closes + fetch 0", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const c = await insertCampaign("کمپین تیک")
    for (let i = 0; i < 3; i++) {
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [randomUUID(), T, `0912000081${i}`, `تیک ${i}`, c, USER],
      )
    }
    const r1 = await insertPausedRun({ campaignId: c, total: 3, pausedAt: YESTERDAY_PAUSE })

    at(TODAY_MORNING)
    const tick = await tickPOST(
      new Request(`http://localhost/api/v1/sms/campaign-dispatch/${r1}/tick`, { method: "POST" }),
      { params: Promise.resolve({ id: r1 }) },
    )
    const json = (await tick.json()) as { done?: boolean; supersededStale?: boolean }
    expect(tick.status).toBe(200)
    expect(json.done).toBe(true)
    expect(json.supersededStale).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    const { rows: r1Db } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [r1],
    )
    expect(r1Db[0]?.status).toBe("cancelled")
    expect(r1Db[0]?.last_error).toBe("superseded_stale")

    const { rows: out } = await admin.query<{ status: string; error: string | null }>(
      `select status, error from sms_outbox where campaign_id = $1`,
      [c],
    )
    expect(out).toHaveLength(3)
    expect(out.every((r) => r.status === "failed" && r.error === "superseded_stale")).toBe(true)
    expect(await auditSupersedeCount(r1)).toBe(1)
  })

  it("E2-S2: same-campaign runAll commits close + truthful Persian; idempotent", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const c = await insertCampaign("کمپین همان")
    for (let i = 0; i < 3; i++) {
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [randomUUID(), T, `0912000082${i}`, `همان ${i}`, c, USER],
      )
    }
    const r1 = await insertPausedRun({ campaignId: c, total: 3, pausedAt: YESTERDAY_PAUSE })

    at(TODAY_MORNING)
    const first = await startRunAll(c)
    expect(first.res.status).toBe(409)
    const firstBody = first.json as { error?: string; message?: string }
    const firstMsg = firstBody.error ?? firstBody.message ?? ""
    expect(firstMsg).toBe(SUPERSEDED_STALE_USER_MESSAGE)
    expect(firstMsg).not.toContain("پیامی در صف این کمپین نیست")
    expect(fetchMock).toHaveBeenCalledTimes(0)

    const { rows: r1Db } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [r1],
    )
    expect(r1Db[0]?.status).toBe("cancelled")
    expect(r1Db[0]?.last_error).toBe("superseded_stale")

    const { rows: out } = await admin.query<{ n: string }>(
      `select count(*)::text as n from sms_outbox
       where campaign_id = $1 and status = 'failed' and error = 'superseded_stale'`,
      [c],
    )
    expect(Number(out[0]?.n)).toBe(3)
    expect(await auditSupersedeCount(r1)).toBe(1)

    // Repeat with stale fingerprint (queue already empty) — still truthful, no further change.
    const issued = issueSmsConfirmation({
      tenantId: T,
      userId: USER,
      actor: "user",
      scope: "campaign",
      campaignId: c,
      mode: "queued",
      ids: [],
      runAll: true,
      queueFingerprint: "a".repeat(64),
      queueCount: 3,
      rowDigest: "b".repeat(64),
    })
    const again = await sendQueuedPOST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken: issued.confirmationToken }),
      }),
      {},
    )
    const againJson = (await again.json()) as { error?: string }
    expect(again.status).toBe(409)
    expect(againJson.error).toBe(SUPERSEDED_STALE_USER_MESSAGE)
    expect(await auditSupersedeCount(r1)).toBe(1)
    expect(Number(out[0]?.n)).toBe(3)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("E2-S3: today pause untouched; non-campaign outbox untouched", async () => {
    enableLiveSendEnv()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await wipeCampaignData()

    const c = await insertCampaign("کمپین امروز نگه")
    for (let i = 0; i < 2; i++) {
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
         values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
        [randomUUID(), T, `0912000083${i}`, `امروز ${i}`, c, USER],
      )
    }
    const rToday = await insertPausedRun({ campaignId: c, total: 2, pausedAt: TODAY_PAUSE })

    const remindId = randomUUID()
    const manualId = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
       values ($1, $2, 'appointment_reminder', '09120000510', 'یادآوری', '3000100', 'queued', $3)`,
      [remindId, T, USER],
    )
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
       values ($1, $2, 'manual', '09120000510', 'دستی', '3000100', 'queued', $3)`,
      [manualId, T, USER],
    )

    // Still inside marketing quiet hours same day — pause must remain, not supersede.
    at("2026-06-15T08:55:00+03:30")
    const tick = await tickPOST(
      new Request(`http://localhost/api/v1/sms/campaign-dispatch/${rToday}/tick`, { method: "POST" }),
      { params: Promise.resolve({ id: rToday }) },
    )
    const tickJson = (await tick.json()) as { paused?: boolean; done?: boolean }
    expect(tick.status).toBe(200)
    expect(tickJson.paused).toBe(true)
    expect(tickJson.done).not.toBe(true)

    const { rows: runDb } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [rToday],
    )
    expect(runDb[0]?.status).toBe("pending")
    expect(runDb[0]?.last_error?.startsWith("PAUSE_QUIET|")).toBe(true)

    at(TODAY_START)
    const other = await insertCampaign("کمپین دیگر امروز")
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, line_number, status, campaign_id, created_by)
       values ($1, $2, 'campaign', $3, $4, '2000', 'queued', $5, $6)`,
      [randomUUID(), T, "09120000840", "دیگر", other, USER],
    )
    const started = await startRunAll(other)
    expect(started.res.status).toBe(200)

    const { rows: still } = await admin.query<{ status: string; last_error: string | null }>(
      `select status, last_error from sms_campaign_dispatch_runs where id = $1`,
      [rToday],
    )
    expect(still[0]?.status).toBe("pending")
    expect(still[0]?.last_error?.startsWith("PAUSE_QUIET|")).toBe(true)

    const { rows: campQueued } = await admin.query<{ status: string }>(
      `select status from sms_outbox where campaign_id = $1`,
      [c],
    )
    expect(campQueued.every((r) => r.status === "queued")).toBe(true)

    const { rows: nonCampaign } = await admin.query<{ id: string; status: string }>(
      `select id::text as id, status from sms_outbox where id = any($1::uuid[])`,
      [[remindId, manualId]],
    )
    expect(nonCampaign).toHaveLength(2)
    expect(nonCampaign.every((r) => r.status === "queued")).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })
})
