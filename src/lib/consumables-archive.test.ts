import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"

// Runs the real PATCH/DELETE/GET routes through `withTenant` + RLS against the
// isolated synthetic PostgreSQL only (see `vishnu-ci-local`). Opt-in, because
// `npm test` runs in CI before the database is initialized.
const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (process.env.CONSUMABLES_DB_TEST !== "local-synthetic-only" || !process.env.APP_DATABASE_URL) return false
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
const PROVIDER = randomUUID()
const PATIENT = randomUUID()

describe.skipIf(!enabled)("consumable item archive", () => {
  const admin = new Client({ connectionString: adminUrl })
  let PATCH: typeof import("@/app/api/v1/consumables/[id]/route").PATCH
  let DELETE: typeof import("@/app/api/v1/consumables/[id]/route").DELETE
  let GET: typeof import("@/app/api/v1/consumables/route").GET

  beforeAll(async () => {
    await admin.connect()
    await admin.query("insert into tenants (id, name) values ($1, 'synthetic archive test')", [T])
    await admin.query("insert into service_lines (id, tenant_id, code, name) values ($1, $2, 'syn', 'ساختگی')", [LINE, T])
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role) values ($1, $2, 'ساختگی', '09000000001', 'x', 'management')",
      [USER, T],
    )
    await admin.query(
      "insert into service_catalog (id, tenant_id, line_id, name, pricing_model, default_price) values ($1, $2, $3, 'ساختگی', 'fixed', 0)",
      [SERVICE, T, LINE],
    )
    await admin.query("insert into providers (id, tenant_id, name, line_id, type) values ($1, $2, 'ساختگی', $3, 'پزشک')", [
      PROVIDER,
      T,
      LINE,
    ])
    await admin.query("insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'SYN-1', $3, 'ساختگی')", [
      PATIENT,
      T,
      LINE,
    ])
    state.session = { uid: USER, tid: T, role: "management", lineId: null, exp: 9999999999 }
    ;({ PATCH, DELETE } = await import("@/app/api/v1/consumables/[id]/route"))
    ;({ GET } = await import("@/app/api/v1/consumables/route"))
  })

  afterAll(async () => {
    for (const table of [
      "audit_logs",
      "consumable_usages",
      "service_records",
      "stock_movements",
      "service_recipes",
      "consumable_items",
      "patients",
      "providers",
      "service_catalog",
      "users",
      "service_lines",
    ])
      await admin.query(`delete from ${table} where tenant_id = $1`, [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  it("archiving an item hides it from GET and drops it from service recipes", async () => {
    const item = randomUUID()
    await admin.query(
      "insert into consumable_items (id, tenant_id, name, unit, unit_cost) values ($1, $2, 'ساختگی', 'عدد', 1000)",
      [item, T],
    )
    await admin.query("insert into service_recipes (id, tenant_id, service_id, item_id, qty) values ($1, $2, $3, $4, 1)", [
      randomUUID(),
      T,
      SERVICE,
      item,
    ])

    const res = await PATCH(
      new Request(`http://localhost/api/v1/consumables/${item}`, {
        method: "PATCH",
        body: JSON.stringify({ archived: true }),
      }),
      { params: Promise.resolve({ id: item }) },
    )
    expect(res.status).toBe(200)

    const list = await GET(new Request("http://localhost/api/v1/consumables"), {})
    const rows = (await list.json()) as { id: string }[]
    expect(rows.some((r) => r.id === item)).toBe(false)

    const recipes = await admin.query("select 1 from service_recipes where item_id = $1", [item])
    expect(recipes.rowCount).toBe(0)
  })

  it("deleting an item with recorded usage is blocked with usage_locked", async () => {
    const item = randomUUID()
    await admin.query(
      "insert into consumable_items (id, tenant_id, name, unit, unit_cost) values ($1, $2, 'ساختگی', 'عدد', 1000)",
      [item, T],
    )
    const record = randomUUID()
    await admin.query(
      "insert into service_records (id, tenant_id, patient_id, service_id, provider_id, line_id, performed_at, amount) values ($1, $2, $3, $4, $5, $6, now(), 0)",
      [record, T, PATIENT, SERVICE, PROVIDER, LINE],
    )
    await admin.query(
      "insert into consumable_usages (id, tenant_id, service_record_id, item_id, qty, cost_at_use) values ($1, $2, $3, $4, 1, 1000)",
      [randomUUID(), T, record, item],
    )

    const res = await DELETE(new Request(`http://localhost/api/v1/consumables/${item}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: item }),
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { code?: string }
    expect(body.code).toBe("usage_locked")
  })
})
