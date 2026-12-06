/**
 * Brief B safety acceptance (savepoint + remindSms + auto_enabled).
 * Real Postgres after migrate (`SMS_POLICY_DB_TEST=local-synthetic-only`).
 * Fetch mocked. SMS_PROVIDER=disabled — never network.
 *
 * S1 flag ON + enqueue throws → booking ok, 0 confirmation, error logged
 * S2 flag ON normal → 1 row; duplicate no 2nd; remindSms OFF → 0
 * S3 flag OFF → 0; instant checkbox hidden; template hints match vars
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { bookingConfirmationBody, ensureBookingConfirmationQueued } from "./booking-confirmation-sms"
import { instantSmsSettingKinds } from "./sms-kinds"
import { SMS_TEMPLATE_VAR_HINTS } from "./sms-templates"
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

const state = vi.hoisted(() => ({
  session: null as SessionPayload | null,
  enqueueFail: false as boolean,
}))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => null }))
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("./session")>()),
  requireSession: async () => state.session,
}))
vi.mock("@/lib/booking-confirmation-sms", async (original) => {
  const actual = await original<typeof import("@/lib/booking-confirmation-sms")>()
  return {
    ...actual,
    ensureBookingConfirmationQueued: vi.fn(async (...args: Parameters<typeof actual.ensureBookingConfirmationQueued>) => {
      if (state.enqueueFail) throw new Error("forced enqueue failure")
      return actual.ensureBookingConfirmationQueued(...args)
    }),
  }
})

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

describe.skipIf(!enabled)("SMS booking confirmation (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let appointmentsPOST: typeof import("@/app/api/v1/appointments/route").POST
  let fetchMock: ReturnType<typeof vi.fn>

  afterEach(() => {
    state.enqueueFail = false
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.mocked(ensureBookingConfirmationQueued).mockClear()
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[key]
    }
  })

  beforeAll(async () => {
    process.env.SESSION_SECRET ??= "vishnu-ci-synthetic-only-session-secret-000000000000"
    process.env.SMS_PROVIDER = "disabled"
    await admin.connect()
    await admin.query(`insert into tenants (id, name, config) values ($1, 'sms booking confirm', $2::jsonb)`, [
      T,
      JSON.stringify({
        sms: {
          service_line: "3000100",
          auto_enabled: { booking_confirmation: true },
        },
      }),
    ])
    await admin.query(
      `insert into users (id, tenant_id, name, phone, password_hash, role, is_owner)
       values ($1, $2, 'منشی', '09000000994', 'x', 'management', true)`,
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
    appointmentsPOST = (await import("@/app/api/v1/appointments/route")).POST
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

  async function createPatient(phone: string | null, name = "سارا") {
    const id = randomUUID()
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id)
       values ($1, $2, $3, $4, $5, null)`,
      [id, T, name, phone, `BC-${id.slice(0, 8)}`],
    )
    return id
  }

  async function createAppointment(input: {
    patientId: string
    startsAt: Date
    remindSms?: boolean
  }) {
    const endsAt = new Date(input.startsAt.getTime() + 30 * 60_000)
    const body: Record<string, unknown> = {
      patientId: input.patientId,
      providerId: PROVIDER,
      startsAt: input.startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      note: "تست تأیید",
    }
    if (input.remindSms !== undefined) body.remindSms = input.remindSms
    const res = await appointmentsPOST(
      new Request("http://localhost/api/v1/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      {},
    )
    const json = (await res.json()) as { id?: string; message?: string; remindSms?: boolean }
    return { res, json }
  }

  it("S1: enqueue throw → booking succeeds, 0 confirmation, error logged", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    state.enqueueFail = true

    const startsAt = new Date("2026-07-01T14:00:00+03:30")
    const patientId = await createPatient("09120000510", "ایمن")
    const { res, json } = await createAppointment({ patientId, startsAt, remindSms: true })
    expect(res.status).toBe(201)
    expect(json.id).toBeTruthy()

    const { rows: appts } = await admin.query(`select id from appointments where id = $1`, [json.id])
    expect(appts).toHaveLength(1)

    const { rows: out } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = 'booking_confirmation'`,
      [T, json.id],
    )
    expect(out).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(0)
    expect(ensureBookingConfirmationQueued).toHaveBeenCalled()

    expect(log).toHaveBeenCalled()
    const logged = log.mock.calls.some(
      (args) =>
        args[0] === "booking_confirmation enqueue failed" &&
        typeof args[1] === "object" &&
        args[1] !== null &&
        (args[1] as { appointmentId?: string }).appointmentId === json.id &&
        !JSON.stringify(args[1]).includes("09120000510") &&
        !JSON.stringify(args[1]).includes("ایمن"),
    )
    expect(logged).toBe(true)
    log.mockRestore()
  })

  it("S1b: real PG enum error → booking ok; log has no phone/name", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    state.enqueueFail = false

    const phone = "09120000519"
    const name = "پی‌آی‌آی‌ممنوع"
    await admin.query(
      `ALTER TYPE public.sms_kind RENAME VALUE 'booking_confirmation' TO 'booking_confirmation__gone'`,
    )
    try {
      const startsAt = new Date("2026-07-01T16:00:00+03:30")
      const patientId = await createPatient(phone, name)
      const { res, json } = await createAppointment({ patientId, startsAt, remindSms: true })
      expect(res.status).toBe(201)
      expect(json.id).toBeTruthy()

      const { rows: appts } = await admin.query(`select id from appointments where id = $1`, [json.id])
      expect(appts).toHaveLength(1)

      // Enum label is renamed — compare kind as text, not as the missing label.
      const { rows: out } = await admin.query(
        `select id from sms_outbox where tenant_id = $1 and appointment_id = $2`,
        [T, json.id],
      )
      expect(out).toHaveLength(0)
      expect(fetchMock).toHaveBeenCalledTimes(0)

      expect(log).toHaveBeenCalled()
      const blob = JSON.stringify(log.mock.calls)
      expect(blob).not.toContain(phone)
      expect(blob).not.toContain(name)
      expect(blob).not.toContain("Failed query")
      expect(blob).not.toContain("params:")
      const safe = log.mock.calls.some(
        (args) =>
          args[0] === "booking_confirmation enqueue failed" &&
          typeof args[1] === "object" &&
          args[1] !== null &&
          (args[1] as { appointmentId?: string }).appointmentId === json.id &&
          typeof (args[1] as { code?: string }).code === "string" &&
          typeof (args[1] as { message?: string }).message === "string" &&
          !(args[1] as { message: string }).message.includes(phone) &&
          !(args[1] as { message: string }).message.includes(name),
      )
      expect(safe).toBe(true)
    } finally {
      await admin
        .query(
          `ALTER TYPE public.sms_kind RENAME VALUE 'booking_confirmation__gone' TO 'booking_confirmation'`,
        )
        .catch(() => undefined)
      log.mockRestore()
    }
  })

  it("S2: flag ON → 1 row; duplicate no 2nd; remindSms OFF → 0", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const startsAt = new Date("2026-07-02T14:00:00+03:30")
    const patientId = await createPatient("09120000511", "سارا")
    const first = await createAppointment({ patientId, startsAt, remindSms: true })
    expect(first.res.status).toBe(201)

    const expected = bookingConfirmationBody({ patientName: "سارا", startsAt })
    const { rows } = await admin.query<{ body: string; kind: string; status: string }>(
      `select body, kind, status from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = 'booking_confirmation'`,
      [T, first.json.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.body).toBe(expected)
    expect(rows[0]!.status).toBe("queued")

    const dup = await createAppointment({ patientId, startsAt, remindSms: true })
    expect(dup.res.status).toBe(409)
    const { rows: afterDup } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = 'booking_confirmation'`,
      [T, first.json.id],
    )
    expect(afterDup).toHaveLength(1)

    const offPatient = await createPatient("09120000512", "خاموش‌یادآوری")
    const toggled = await createAppointment({
      patientId: offPatient,
      startsAt: new Date("2026-07-03T11:00:00+03:30"),
      remindSms: false,
    })
    expect(toggled.res.status).toBe(201)
    expect(toggled.json.remindSms).toBe(false)
    const { rows: toggledOut } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = 'booking_confirmation'`,
      [T, toggled.json.id],
    )
    expect(toggledOut).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S3: flag OFF → 0 rows; settings hide instant + hint vars only", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,booking_confirmation}', 'false'::jsonb)
       where id = $1`,
      [T],
    )
    const patientId = await createPatient("09120000513", "پرچم‌خاموش")
    const created = await createAppointment({
      patientId,
      startsAt: new Date("2026-07-04T11:00:00+03:30"),
      remindSms: true,
    })
    expect(created.res.status).toBe(201)
    const { rows } = await admin.query(
      `select id from sms_outbox
       where tenant_id = $1 and appointment_id = $2 and kind = 'booking_confirmation'`,
      [T, created.json.id],
    )
    expect(rows).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    // Restore for isolation
    await admin.query(
      `update tenants set config = jsonb_set(config, '{sms,auto_enabled,booking_confirmation}', 'true'::jsonb)
       where id = $1`,
      [T],
    )

    expect(instantSmsSettingKinds()).not.toContain("booking_confirmation")
    expect(SMS_TEMPLATE_VAR_HINTS.booking_confirmation).toEqual(["نام", "تاریخ", "ساعت"])
    expect(SMS_TEMPLATE_VAR_HINTS.booking_confirmation).not.toContain("clinic")
    expect(SMS_TEMPLATE_VAR_HINTS.booking_confirmation).not.toContain("name")
  })
})
