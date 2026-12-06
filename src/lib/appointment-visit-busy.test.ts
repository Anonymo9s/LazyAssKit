import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"

// Runs the real PATCH route through `withTenant` + RLS against the isolated
// synthetic PostgreSQL only (see `vishnu-ci-local`). Opt-in, because `npm test`
// runs in CI before the database is initialized.
const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (process.env.APPOINTMENT_DB_TEST !== "local-synthetic-only" || !process.env.APP_DATABASE_URL) return false
  const url = new URL(adminUrl)
  return url.hostname === "127.0.0.1" && url.port === "55433" && url.pathname === "/vishnu_test"
})()

const state = vi.hoisted(() => ({ session: null as SessionPayload | null }))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => null }))
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  requireSession: async () => state.session,
}))

const T = randomUUID()
const LINE = randomUUID()
const USER = randomUUID()
const SERVICE = randomUUID()
const PATIENT = randomUUID()

describe.skipIf(!enabled)("PATCH /appointments/:id — one patient inside per provider", () => {
  const admin = new Client({ connectionString: adminUrl })
  let PATCH: typeof import("@/app/api/v1/appointments/[id]/route").PATCH

  async function provider() {
    const id = randomUUID()
    await admin.query("insert into providers (id, tenant_id, name, line_id, type) values ($1, $2, 'ساختگی', $3, 'پزشک')", [id, T, LINE])
    return id
  }
  async function appointment(providerId: string, startsAt: string, status: string) {
    const id = randomUUID()
    const start = new Date(startsAt)
    await admin.query(
      "insert into appointments (id, tenant_id, patient_id, service_id, provider_id, starts_at, ends_at, status) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, T, PATIENT, SERVICE, providerId, start, new Date(start.getTime() + 30 * 60_000), status],
    )
    return id
  }
  const patch = (id: string, body: Record<string, unknown>) =>
    PATCH(new Request(`http://localhost/api/v1/appointments/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ id }) })
  const sendInside = (id: string) => patch(id, { status: "in_visit" })
  // The busy window is the Tehran day of the server clock, so pin it.
  const at = (iso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(iso))
  }
  afterEach(() => vi.useRealTimers())

  beforeAll(async () => {
    await admin.connect()
    await admin.query("insert into tenants (id, name) values ($1, 'synthetic busy test')", [T])
    await admin.query("insert into service_lines (id, tenant_id, code, name) values ($1, $2, 'syn', 'ساختگی')", [LINE, T])
    await admin.query("insert into users (id, tenant_id, name, phone, password_hash, role) values ($1, $2, 'ساختگی', '09000000000', 'x', 'secretary')", [USER, T])
    await admin.query("insert into service_catalog (id, tenant_id, line_id, name, pricing_model, default_price) values ($1, $2, $3, 'ساختگی', 'fixed', 0)", [SERVICE, T, LINE])
    await admin.query("insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'SYN-1', $3, 'ساختگی')", [PATIENT, T, LINE])
    state.session = { uid: USER, tid: T, role: "secretary", lineId: null, exp: 9999999999 }
    PATCH = (await import("@/app/api/v1/appointments/[id]/route")).PATCH
  })

  afterAll(async () => {
    for (const table of ["audit_logs", "recalls", "appointments", "patients", "service_catalog", "users", "providers", "service_lines"])
      await admin.query(`delete from ${table} where tenant_id = $1`, [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  it("a visit left open on an earlier Tehran day does not block today", async () => {
    at("2026-09-20T12:00:00+03:30")
    const p = await provider()
    await appointment(p, "2026-09-19T10:00:00+03:30", "in_visit")
    const today = await appointment(p, "2026-09-20T10:00:00+03:30", "arrived")
    const res = await sendInside(today)
    expect(res.status).toBe(200)

    // `/flow` lists only earlier-day visits still open, not today's
    const { GET } = await import("@/app/api/v1/visits/route")
    const list = await GET(new Request("http://localhost/api/v1/visits?day=2026-09-20&open=earlier"), {})
    const body = (await list.json()) as { rows: { id: string; status: string; startsAt: string }[] }
    const mine = body.rows.filter((r) => r.id !== today)
    expect(body.rows.some((r) => r.id === today)).toBe(false)
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((r) => r.status === "in_visit" && r.startsAt < "2026-09-19T20:30:00.000Z")).toBe(true)
  })

  it("another open visit on the same Tehran day still blocks", async () => {
    at("2026-09-21T23:10:00+03:30")
    const p = await provider()
    // 00:30 Tehran is still the previous UTC day — must count as the same business day
    await appointment(p, "2026-09-21T00:30:00+03:30", "in_visit")
    const later = await appointment(p, "2026-09-21T23:00:00+03:30", "arrived")
    const res = await sendInside(later)
    expect(res.status).toBe(409)
  })
  it("sending tomorrow's booking in early is blocked while today's visit is open", async () => {
    at("2026-09-22T12:00:00+03:30")
    const p = await provider()
    await appointment(p, "2026-09-22T10:00:00+03:30", "in_visit")
    const tomorrow = await appointment(p, "2026-09-23T10:00:00+03:30", "arrived")
    expect((await sendInside(tomorrow)).status).toBe(409)
  })

  it("moving an open visit back onto today is re-checked", async () => {
    at("2026-09-24T12:00:00+03:30")
    const p = await provider()
    await appointment(p, "2026-09-24T10:00:00+03:30", "in_visit")
    const early = await appointment(p, "2026-09-25T10:00:00+03:30", "in_visit")
    const res = await patch(early, { startsAt: "2026-09-24T11:00:00+03:30", endsAt: "2026-09-24T11:30:00+03:30" })
    expect(res.status).toBe(409)
  })

  it("a future-dated open visit still blocks sending someone in today", async () => {
    at("2026-09-26T12:00:00+03:30")
    const p = await provider()
    await appointment(p, "2026-09-27T10:00:00+03:30", "in_visit")
    const today = await appointment(p, "2026-09-26T11:00:00+03:30", "arrived")
    expect((await sendInside(today)).status).toBe(409)
  })
})
