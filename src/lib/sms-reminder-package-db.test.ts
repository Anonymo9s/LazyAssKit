/**
 * Package-1 acceptance: batch enqueue tomorrow, default remindSms, recall SMS badge.
 * Real Postgres after migrate (`SMS_POLICY_DB_TEST=local-synthetic-only`).
 * Fetch mocked & counted. SMS_PROVIDER=disabled — never network.
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { dayWindow, reminderCallDay, reminderCallDayLabel } from "@/lib/appointment"
import { tehranIsoDate } from "@/lib/date"
import type { SessionPayload } from "./session"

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
const PROVIDER = randomUUID()

const ENV_KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_DRY_RUN",
  "SMS_TEST_ALLOWLIST",
] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

describe.skipIf(!enabled)("SMS reminder package-1 acceptance (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let enqueuePOST: typeof import("@/app/api/v1/sms/enqueue-reminders/route").POST
  let reminderCallsGET: typeof import("@/app/api/v1/appointments/reminder-calls/route").GET
  let appointmentsPOST: typeof import("@/app/api/v1/appointments/route").POST
  let recallsGET: typeof import("@/app/api/v1/recalls/route").GET
  let fetchMock: ReturnType<typeof vi.fn>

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
    process.env.SMS_PROVIDER = "disabled"
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, config) values ($1, 'sms reminder pkg', $2::jsonb)`,
      [
        T,
        JSON.stringify({
          sms: {
            service_line: "3000100",
            auto_enabled: { appointment_reminder: true },
          },
        }),
      ],
    )
    await admin.query(
      `insert into users (id, tenant_id, name, phone, password_hash, role, is_owner)
       values ($1, $2, 'منشی', '09000000993', 'x', 'management', true)`,
      [USER, T],
    )
    await admin.query(
      `insert into providers (id, tenant_id, name, type) values ($1, $2, 'پزشک تست', 'پزشک')`,
      [PROVIDER, T],
    )
    state.session = {
      uid: USER,
      tid: T,
      role: "management",
      lineId: null,
      owner: true,
      exp: 9999999999,
    }
    enqueuePOST = (await import("@/app/api/v1/sms/enqueue-reminders/route")).POST
    reminderCallsGET = (await import("@/app/api/v1/appointments/reminder-calls/route")).GET
    appointmentsPOST = (await import("@/app/api/v1/appointments/route")).POST
    recallsGET = (await import("@/app/api/v1/recalls/route")).GET
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from appointments where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from recalls where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from patients where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from providers where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  it("S1: batch enqueue tomorrow — 2 queued, idempotent, disabled gate, reminder-calls state", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    // Fixed Tehran Wednesday so reminderCallDay === calendar tomorrow (no Friday skip).
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-06-10T12:00:00+03:30"))
    const tomorrow = reminderCallDay()
    expect(tomorrow).toBe(tehranIsoDate(new Date(Date.now() + 86_400_000)))
    const window = dayWindow(tomorrow)!
    const starts = [
      new Date(window.from.getTime() + 10 * 3_600_000),
      new Date(window.from.getTime() + 11 * 3_600_000),
      new Date(window.from.getTime() + 12 * 3_600_000),
    ]

    const patients = [randomUUID(), randomUUID(), randomUUID()]
    const appts = [randomUUID(), randomUUID(), randomUUID()]
    const statuses = ["booked", "confirmed", "canceled"] as const
    for (let i = 0; i < 3; i++) {
      await admin.query(
        `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
         values ($1, $2, $3, $4, $5, null)`,
        [patients[i], T, `بیمار ${i}`, `0912000051${i}`, `PR-${i}`],
      )
      await admin.query(
        `insert into appointments
          (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, remind_sms)
         values ($1, $2, $3, $4, $5, $6, $7, true)`,
        [
          appts[i],
          T,
          patients[i],
          PROVIDER,
          starts[i].toISOString(),
          new Date(starts[i].getTime() + 30 * 60_000).toISOString(),
          statuses[i],
        ],
      )
    }

    const callEnqueue = () =>
      enqueuePOST(new Request("http://localhost/api/v1/sms/enqueue-reminders", { method: "POST" }), {})

    const first = await callEnqueue()
    const firstJson = (await first.json()) as {
      queued: number
      candidates: number
      disabled?: boolean
    }
    expect(first.status).toBe(200)
    expect(firstJson.disabled).toBeUndefined()
    expect(firstJson.candidates).toBe(2)
    expect(firstJson.queued).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    const { rows: out1 } = await admin.query<{ id: string; status: string }>(
      `select id, status from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder' and appointment_id = any($2::uuid[])`,
      [T, appts],
    )
    expect(out1).toHaveLength(2)
    expect(out1.every((r) => r.status === "queued")).toBe(true)

    const second = await callEnqueue()
    const secondJson = (await second.json()) as { queued: number; candidates: number }
    expect(secondJson.candidates).toBe(2)
    expect(secondJson.queued).toBe(0)
    const { rows: out2 } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder' and appointment_id = any($2::uuid[])`,
      [T, appts],
    )
    expect(out2).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,appointment_reminder}', 'false'::jsonb)
       where id = $1`,
      [T],
    )
    const off = await callEnqueue()
    const offJson = (await off.json()) as { queued: number; disabled?: boolean }
    expect(offJson.disabled).toBe(true)
    expect(offJson.queued).toBe(0)
    const { rows: out3 } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder' and appointment_id = any($2::uuid[])`,
      [T, appts],
    )
    expect(out3).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    // Restore toggle for later tests / reminder-calls.
    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,appointment_reminder}', 'true'::jsonb)
       where id = $1`,
      [T],
    )

    const list = await reminderCallsGET(
      new Request("http://localhost/api/v1/appointments/reminder-calls"),
      {},
    )
    const listJson = (await list.json()) as {
      rows: { id: string; smsStatus: string | null }[]
    }
    expect(list.status).toBe(200)
    const expectedIds = new Set<string>(appts.slice(0, 2))
    const queuedRows = listJson.rows.filter((r) => expectedIds.has(r.id))
    expect(queuedRows).toHaveLength(2)
    expect(queuedRows.every((r) => r.smsStatus === "queued")).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S2: POST appointments default remindSms true; explicit false honored; old row untouched", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const existingId = randomUUID()
    const patientId = randomUUID()
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
       values ($1, $2, 'قدیمی', '09120000520', 'OLD-R', null)`,
      [patientId, T],
    )
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, remind_sms)
       values ($1, $2, $3, $4, now() + interval '2 days', now() + interval '2 days' + interval '30 minutes', 'booked', false)`,
      [existingId, T, patientId, PROVIDER],
    )

    const base = {
      patientId,
      providerId: PROVIDER,
      startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 3 * 86_400_000 + 30 * 60_000).toISOString(),
      note: "تست",
    }

    const omit = await appointmentsPOST(
      new Request("http://localhost/api/v1/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(base),
      }),
      {},
    )
    const omitJson = (await omit.json()) as { id: string; remindSms: boolean }
    expect(omit.status).toBe(201)
    expect(omitJson.remindSms).toBe(true)
    const { rows: omitDb } = await admin.query<{ remind_sms: boolean }>(
      `select remind_sms from appointments where id = $1`,
      [omitJson.id],
    )
    expect(omitDb[0]?.remind_sms).toBe(true)

    const explicit = await appointmentsPOST(
      new Request("http://localhost/api/v1/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...base, startsAt: new Date(Date.now() + 4 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 4 * 86_400_000 + 30 * 60_000).toISOString(), remindSms: false }),
      }),
      {},
    )
    const explicitJson = (await explicit.json()) as { id: string; remindSms: boolean }
    expect(explicit.status).toBe(201)
    expect(explicitJson.remindSms).toBe(false)

    const { rows: old } = await admin.query<{ remind_sms: boolean }>(
      `select remind_sms from appointments where id = $1`,
      [existingId],
    )
    expect(old[0]?.remind_sms).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("T1: Thursday Tehran — list+enqueue both Saturday; label شنبه; Friday appt skipped; idempotent 0 fetch", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    // پنج‌شنبه ۲۰۲۶-۱۰-۰۱ تهران → reminderCallDay = شنبه ۲۰۲۶-۱۰-۰۳
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-10-01T12:00:00+03:30"))
    const target = reminderCallDay()
    expect(target).toBe("2026-10-03")
    expect(reminderCallDayLabel()).toBe("شنبه")
    const friday = tehranIsoDate(new Date(Date.now() + 86_400_000))
    expect(friday).toBe("2026-10-02")

    const satWindow = dayWindow(target)!
    const friWindow = dayWindow(friday)!
    const satStart = new Date(satWindow.from.getTime() + 10 * 3_600_000)
    const friStart = new Date(friWindow.from.getTime() + 10 * 3_600_000)

    const patientSat = randomUUID()
    const patientFri = randomUUID()
    const apptSat = randomUUID()
    const apptFri = randomUUID()
    for (const [pid, phone, code] of [
      [patientSat, "09120000601", "TH-SAT"],
      [patientFri, "09120000602", "TH-FRI"],
    ] as const) {
      await admin.query(
        `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
         values ($1, $2, $3, $4, $5, null)`,
        [pid, T, code, phone, code],
      )
    }
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, remind_sms)
       values
        ($1, $2, $3, $4, $5, $6, 'booked', true),
        ($7, $2, $8, $4, $9, $10, 'booked', true)`,
      [
        apptSat,
        T,
        patientSat,
        PROVIDER,
        satStart.toISOString(),
        new Date(satStart.getTime() + 30 * 60_000).toISOString(),
        apptFri,
        patientFri,
        friStart.toISOString(),
        new Date(friStart.getTime() + 30 * 60_000).toISOString(),
      ],
    )

    const list = await reminderCallsGET(
      new Request("http://localhost/api/v1/appointments/reminder-calls"),
      {},
    )
    const listJson = (await list.json()) as { day: string; rows: { id: string }[] }
    expect(list.status).toBe(200)
    expect(listJson.day).toBe(target)
    expect(listJson.rows.map((r) => r.id)).toEqual([apptSat])

    const callEnqueue = () =>
      enqueuePOST(new Request("http://localhost/api/v1/sms/enqueue-reminders", { method: "POST" }), {})

    const first = await callEnqueue()
    const firstJson = (await first.json()) as { queued: number; candidates: number }
    expect(first.status).toBe(200)
    expect(firstJson.candidates).toBe(1)
    expect(firstJson.queued).toBe(1)

    const { rows: out1 } = await admin.query<{ appointment_id: string }>(
      `select appointment_id from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder'
         and appointment_id = any($2::uuid[])`,
      [T, [apptSat, apptFri]],
    )
    expect(out1).toHaveLength(1)
    expect(out1[0]?.appointment_id).toBe(apptSat)

    const second = await callEnqueue()
    const secondJson = (await second.json()) as { queued: number; candidates: number }
    expect(secondJson.candidates).toBe(1)
    expect(secondJson.queued).toBe(0)
    const { rows: out2 } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder'
         and appointment_id = any($2::uuid[])`,
      [T, [apptSat, apptFri]],
    )
    expect(out2).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("T2: Sun–Wed and Saturday — enqueue day = calendar tomorrow; label فردا", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    // سه‌شنبه ۲۰۲۶-۰۹-۲۹ → چهارشنبه (رفتار master / بدون پرش جمعه)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-09-29T12:00:00+03:30"))
    const tomorrow = reminderCallDay()
    expect(tomorrow).toBe(tehranIsoDate(new Date(Date.now() + 86_400_000)))
    expect(reminderCallDayLabel()).toBe("فردا")

    const window = dayWindow(tomorrow)!
    const start = new Date(window.from.getTime() + 10 * 3_600_000)
    const patientId = randomUUID()
    const apptId = randomUUID()
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
       values ($1, $2, 'T2', '09120000610', 'T2', null)`,
      [patientId, T],
    )
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, remind_sms)
       values ($1, $2, $3, $4, $5, $6, 'confirmed', true)`,
      [
        apptId,
        T,
        patientId,
        PROVIDER,
        start.toISOString(),
        new Date(start.getTime() + 30 * 60_000).toISOString(),
      ],
    )

    const list = await reminderCallsGET(
      new Request("http://localhost/api/v1/appointments/reminder-calls"),
      {},
    )
    const listJson = (await list.json()) as { day: string; rows: { id: string }[] }
    expect(listJson.day).toBe(tomorrow)
    expect(listJson.rows.map((r) => r.id)).toContain(apptId)

    const res = await enqueuePOST(
      new Request("http://localhost/api/v1/sms/enqueue-reminders", { method: "POST" }),
      {},
    )
    const json = (await res.json()) as { queued: number; candidates: number }
    expect(res.status).toBe(200)
    expect(json.candidates).toBeGreaterThanOrEqual(1)
    expect(json.queued).toBeGreaterThanOrEqual(1)
    const { rows: out } = await admin.query<{ appointment_id: string }>(
      `select appointment_id from sms_outbox
       where tenant_id = $1 and kind = 'appointment_reminder' and appointment_id = $2`,
      [T, apptId],
    )
    expect(out).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S3: recalls list returns latest smsStatus / smsSentAt", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const patientId = randomUUID()
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
       values ($1, $2, 'پیگیری', '09120000530', 'RC-S', null)`,
      [patientId, T],
    )

    const due = tehranIsoDate(new Date())
    const ids = {
      sent: randomUUID(),
      queued: randomUUID(),
      failed: randomUUID(),
      none: randomUUID(),
      dual: randomUUID(),
    }
    for (const [key, id] of Object.entries(ids)) {
      await admin.query(
        `insert into recalls (id, tenant_id, patient_id, kind, due_date, state, priority)
         values ($1, $2, $3, $4, $5::date, 'open', 'normal')`,
        [id, T, patientId, key === "dual" ? "rebook" : "repeat", due],
      )
    }

    const sentAt = new Date("2026-06-15T10:30:00+03:30")
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, recall_id, status, sent_at, created_at)
       values ($1, $2, 'recall', '09120000530', 'sent body', $3, 'sent', $4, $4)`,
      [randomUUID(), T, ids.sent, sentAt.toISOString()],
    )
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, recall_id, status)
       values ($1, $2, 'recall', '09120000530', 'queued body', $3, 'queued')`,
      [randomUUID(), T, ids.queued],
    )
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, recall_id, status, error)
       values ($1, $2, 'recall', '09120000530', 'failed body', $3, 'failed', 'x')`,
      [randomUUID(), T, ids.failed],
    )

    // Two outbox rows for one recall (unique index dropped for this assertion only).
    await admin.query(`drop index if exists sms_outbox_recall_unique`)
    const older = new Date("2026-06-14T09:00:00+03:30")
    const newer = new Date("2026-06-15T11:00:00+03:30")
    const dualOlderId = randomUUID()
    const dualNewerId = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, recall_id, status, created_at, sent_at)
       values
        ($1, $2, 'recall', '09120000530', 'old failed', $3, 'failed', $4, null),
        ($5, $2, 'recall', '09120000530', 'new sent', $3, 'sent', $6, $6)`,
      [dualOlderId, T, ids.dual, older.toISOString(), dualNewerId, newer.toISOString()],
    )

    try {
      const res = await recallsGET(
        new Request(`http://localhost/api/v1/recalls?week=${due}&includeClosed=1&pageSize=50`),
        {},
      )
      const json = (await res.json()) as {
        rows: { id: string; smsStatus: string | null; smsSentAt: string | null }[]
        upcoming: { id: string; smsStatus: string | null; smsSentAt: string | null }[]
      }
      expect(res.status).toBe(200)
      const byId = new Map(
        [...json.rows, ...json.upcoming].map((r) => [r.id, r] as const),
      )

      expect(byId.get(ids.sent)?.smsStatus).toBe("sent")
      expect(byId.get(ids.sent)?.smsSentAt).toBeTruthy()
      expect(byId.get(ids.queued)?.smsStatus).toBe("queued")
      expect(byId.get(ids.queued)?.smsSentAt).toBeNull()
      expect(byId.get(ids.failed)?.smsStatus).toBe("failed")
      expect(byId.get(ids.failed)?.smsSentAt).toBeNull()
      expect(byId.get(ids.none)?.smsStatus).toBeNull()
      expect(byId.get(ids.none)?.smsSentAt).toBeNull()
      expect(byId.get(ids.dual)?.smsStatus).toBe("sent")
      expect(byId.get(ids.dual)?.smsSentAt).toBeTruthy()
      expect(fetchMock).toHaveBeenCalledTimes(0)
    } finally {
      await admin.query(`delete from sms_outbox where id = $1`, [dualOlderId])
      await admin.query(
        `create unique index if not exists sms_outbox_recall_unique on sms_outbox (recall_id) where recall_id is not null`,
      )
    }
  })
})
