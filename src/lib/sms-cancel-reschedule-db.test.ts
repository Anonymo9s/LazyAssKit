/**
 * Brief D acceptance: appointment_cancelled / appointment_rescheduled SMS.
 * Real Postgres after migrate (`SMS_POLICY_DB_TEST=local-synthetic-only`).
 * Fetch mocked & counted. SMS_PROVIDER=disabled — never network.
 *
 * S1 cancel auto_enabled + idempotent + flag off
 * S2 reschedule two slots + same-slot dedupe
 * S3 cancel suppresses queued reminder from send-queued
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { renderSmsTemplate, DEFAULT_SMS_TEMPLATES } from "@/lib/sms-templates"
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
const PATIENT = randomUUID()

const ENV_KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_DRY_RUN",
  "SMS_TEST_ALLOWLIST",
] as const
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

function slot(isoLocal: string): { startsAt: string; endsAt: string } {
  const starts = new Date(`${isoLocal}+03:30`)
  const ends = new Date(starts.getTime() + 30 * 60_000)
  return { startsAt: starts.toISOString(), endsAt: ends.toISOString() }
}

describe.skipIf(!enabled)("SMS cancel/reschedule Phase C acceptance (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let patchAppointment: typeof import("@/app/api/v1/appointments/[id]/route").PATCH
  let sendQueuedPOST: typeof import("@/app/api/v1/sms/send-queued/route").POST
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
      `insert into tenants (id, name, config) values ($1, 'sms cancel/reschedule', $2::jsonb)`,
      [
        T,
        JSON.stringify({
          sms: {
            service_line: "3000100",
            auto_enabled: {
              appointment_cancelled: true,
              appointment_rescheduled: true,
              appointment_reminder: true,
            },
          },
        }),
      ],
    )
    await admin.query(
      `insert into users (id, tenant_id, name, phone, password_hash, role, is_owner)
       values ($1, $2, 'منشی', '09000000994', 'x', 'management', true)`,
      [USER, T],
    )
    await admin.query(
      `insert into providers (id, tenant_id, name, type) values ($1, $2, 'پزشک تست', 'پزشک')`,
      [PROVIDER, T],
    )
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code)
       values ($1, $2, 'آزمایشی لغو', '09120000510', 'CR1')`,
      [PATIENT, T],
    )
    state.session = {
      uid: USER,
      tid: T,
      role: "management",
      lineId: null,
      owner: true,
      exp: 9999999999,
    }
    patchAppointment = (await import("@/app/api/v1/appointments/[id]/route")).PATCH
    sendQueuedPOST = (await import("@/app/api/v1/sms/send-queued/route")).POST
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from appointments where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from patients where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from providers where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  async function insertBooked(startsLocal: string): Promise<string> {
    const id = randomUUID()
    const { startsAt, endsAt } = slot(startsLocal)
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, remind_sms)
       values ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, 'booked', true)`,
      [id, T, PATIENT, PROVIDER, startsAt, endsAt],
    )
    return id
  }

  async function patch(id: string, body: Record<string, unknown>) {
    return patchAppointment(
      new Request(`http://localhost/api/v1/appointments/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    )
  }

  async function rowsFor(appointmentId: string, kind: string) {
    const { rows } = await admin.query<{ id: string; body: string; status: string; kind: string }>(
      `select id, body, status, kind::text as kind from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = $3::sms_kind
       order by created_at`,
      [T, appointmentId, kind],
    )
    return rows
  }

  it("S1: cancel with auto_enabled → one row; repeat → still one; flag off → zero", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const id = await insertBooked("2026-12-10T10:00:00")
    const starts = new Date("2026-12-10T10:00:00+03:30")
    const expected = renderSmsTemplate(DEFAULT_SMS_TEMPLATES.appointment_cancelled, {
      نام: "آزمایشی لغو",
      تاریخ: formatJalaliLong(starts),
      ساعت: formatTehranTime(starts),
    })

    const r1 = await patch(id, { status: "canceled", cancelReason: "کنسلی مراجع" })
    expect(r1.status).toBe(200)
    const afterFirst = await rowsFor(id, "appointment_cancelled")
    expect(afterFirst).toHaveLength(1)
    expect(afterFirst[0]!.body).toBe(expected)
    expect(afterFirst[0]!.body).toContain("لغو شد")
    expect(afterFirst[0]!.body).not.toMatch(/ویشنو|کلینیک|بیعانه|deposit/i)

    const r2 = await patch(id, { status: "canceled", cancelReason: "کنسلی مراجع" })
    expect(r2.status).toBe(200)
    expect(await rowsFor(id, "appointment_cancelled")).toHaveLength(1)

    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,appointment_cancelled}', 'false'::jsonb)
       where id = $1`,
      [T],
    )
    const idOff = await insertBooked("2026-12-11T11:00:00")
    const r3 = await patch(idOff, { status: "canceled", cancelReason: "کنسلی کلینیک" })
    expect(r3.status).toBe(200)
    expect(await rowsFor(idOff, "appointment_cancelled")).toHaveLength(0)

    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,appointment_cancelled}', 'true'::jsonb)
       where id = $1`,
      [T],
    )
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S2: reschedule two slots → two rows; same slot again → no extra", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const id = await insertBooked("2026-12-12T09:00:00")
    const slotA = slot("2026-12-12T14:00:00")
    const slotB = slot("2026-12-13T16:30:00")

    const r1 = await patch(id, slotA)
    expect(r1.status).toBe(200)
    const afterA = await rowsFor(id, "appointment_rescheduled")
    expect(afterA).toHaveLength(1)
    const bodyA = afterA[0]!.body
    expect(bodyA).toContain("تغییر کرد")
    expect(bodyA).toContain(formatJalaliLong(new Date(slotA.startsAt)))
    expect(bodyA).toContain(formatTehranTime(new Date(slotA.startsAt)))
    expect(bodyA).not.toMatch(/ویشنو|کلینیک|بیعانه|deposit/i)

    const r2 = await patch(id, slotB)
    expect(r2.status).toBe(200)
    const afterB = await rowsFor(id, "appointment_rescheduled")
    expect(afterB).toHaveLength(2)
    expect(afterB[1]!.body).toContain(formatJalaliLong(new Date(slotB.startsAt)))
    expect(afterB[1]!.body).toContain(formatTehranTime(new Date(slotB.startsAt)))
    expect(afterB[1]!.body).not.toBe(bodyA)

    const r3 = await patch(id, slotB)
    expect(r3.status).toBe(200)
    expect(await rowsFor(id, "appointment_rescheduled")).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S3: cancel suppresses queued reminder; migration is ADD VALUE + index only", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const id = await insertBooked("2026-12-14T10:00:00")
    const reminderId = randomUUID()
    await admin.query(
      `insert into sms_outbox
        (id, tenant_id, kind, to_phone, body, appointment_id, status, created_by)
       values ($1, $2, 'appointment_reminder', '09120000510', 'یادآوری تست', $3, 'queued', $4)`,
      [reminderId, T, id, USER],
    )

    const cancelRes = await patch(id, { status: "canceled", cancelReason: "کنسلی مراجع" })
    expect(cancelRes.status).toBe(200)

    const { rows: rem } = await admin.query<{ status: string; error: string | null }>(
      `select status, error from sms_outbox where id = $1`,
      [reminderId],
    )
    expect(rem[0]!.status).toBe("failed")
    expect(rem[0]!.error).toBe("appointment_cancelled")

    // send-queued must not claim the suppressed reminder (fetch stays 0)
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "ci-synthetic-only"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    const sendRes = await sendQueuedPOST(
      new Request("http://localhost/api/v1/sms/send-queued", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
      {},
    )
    // Without confirmation / with nothing claimable — must not HTTP
    expect(fetchMock).toHaveBeenCalledTimes(0)
    expect([200, 400, 409]).toContain(sendRes.status)

    const { rows: still } = await admin.query<{ status: string }>(
      `select status from sms_outbox where id = $1`,
      [reminderId],
    )
    expect(still[0]!.status).toBe("failed")

    const mig91 = readFileSync(join(process.cwd(), "drizzle/0091_sms_kind_cancel_reschedule.sql"), "utf8")
    const mig92 = readFileSync(join(process.cwd(), "drizzle/0092_sms_outbox_cancel_reschedule_indexes.sql"), "utf8")
    expect(mig91).toMatch(/ADD VALUE IF NOT EXISTS 'appointment_cancelled'/)
    expect(mig91).toMatch(/ADD VALUE IF NOT EXISTS 'appointment_rescheduled'/)
    expect(mig91).not.toMatch(/CREATE TABLE|ALTER TABLE|CREATE TYPE/i)
    expect(mig92).toMatch(/sms_outbox_appointment_cancelled_unique/)
    expect(mig92).toMatch(/sms_outbox_appointment_rescheduled_slot_unique/)
    expect(mig92).not.toMatch(/CREATE TABLE|ALTER TABLE|ADD VALUE/i)
    expect(mig91 + mig92).toMatch(/ADD VALUE/)
    expect(mig91 + mig92).toMatch(/CREATE UNIQUE INDEX/)
  })
})
