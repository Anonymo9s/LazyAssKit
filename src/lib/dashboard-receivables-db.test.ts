/**
 * Opt-in throwaway Postgres check: KPI card total == receivables drilldown
 * page total on synthetic rows only (see vishnu-ci-local).
 *
 * Enable with:
 *   RECEIVABLES_DB_TEST=local-synthetic-only
 *   DATABASE_URL / APP_DATABASE_URL pointing at 127.0.0.1:55433/vishnu_test
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withTenant } from "@/db"
import { patientReceivablesBetween, patientReceivablesDrilldownBetween } from "./dashboard-receivables-db"

const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (process.env.RECEIVABLES_DB_TEST !== "local-synthetic-only" || !process.env.APP_DATABASE_URL) {
    return false
  }
  try {
    const url = new URL(adminUrl)
    return url.hostname === "127.0.0.1" && url.port === "55433" && url.pathname === "/vishnu_test"
  } catch {
    return false
  }
})()

const T = randomUUID()
const LINE = randomUUID()
const USER = randomUUID()
const SERVICE = randomUUID()
const PROVIDER = randomUUID()
const PATIENT_A = randomUUID()
const PATIENT_B = randomUUID()
const PKG = randomUUID()
const APPT = randomUUID()
const FROM = new Date("2026-11-01T00:00:00+03:30")
const TO = new Date("2026-12-01T00:00:00+03:30")

describe.skipIf(!enabled)("patientReceivablesDrilldownBetween — throwaway DB", () => {
  const admin = new Client({ connectionString: adminUrl })

  beforeAll(async () => {
    await admin.connect()
    await admin.query("insert into tenants (id, name) values ($1, 'synthetic receivables')", [T])
    await admin.query(
      "insert into service_lines (id, tenant_id, code, name) values ($1, $2, 'syn-r', 'لاین ساختگی')",
      [LINE, T],
    )
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role) values ($1, $2, 'ساختگی', '09000000999', 'x', 'management')",
      [USER, T],
    )
    await admin.query(
      "insert into providers (id, tenant_id, name, line_id, type) values ($1, $2, 'پزشک ساختگی', $3, 'پزشک')",
      [PROVIDER, T, LINE],
    )
    await admin.query(
      "insert into service_catalog (id, tenant_id, line_id, name, pricing_model, default_price) values ($1, $2, $3, 'خدمت ساختگی', 'fixed', 10000000)",
      [SERVICE, T, LINE],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name, phone) values ($1, $2, 'SYN-R1', $3, 'مراجع ساختگی آ', '09000000011')",
      [PATIENT_A, T, LINE],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name, phone) values ($1, $2, 'SYN-R2', $3, 'مراجع ساختگی ب', '09000000012')",
      [PATIENT_B, T, LINE],
    )
    await admin.query(
      `insert into appointments (id, tenant_id, patient_id, service_id, provider_id, starts_at, ends_at, status, prepaid_amount)
       values ($1, $2, $3, $4, $5, $6, $7, 'done', 0)`,
      [
        APPT,
        T,
        PATIENT_A,
        SERVICE,
        PROVIDER,
        new Date("2026-11-10T10:00:00+03:30"),
        new Date("2026-11-10T10:30:00+03:30"),
      ],
    )
    await admin.query(
      `insert into service_records
        (id, tenant_id, patient_id, service_id, provider_id, line_id, appointment_id, performed_at, amount, discount, paid_amount, confirmed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 10000000, 0, 0, now())`,
      [randomUUID(), T, PATIENT_A, SERVICE, PROVIDER, LINE, APPT, new Date("2026-11-10T10:15:00+03:30")],
    )
    await admin.query(
      `insert into packages (id, tenant_id, name, price, provider_id, sessions_total)
       values ($1, $2, 'دوره ساختگی', 5000000, $3, 5)`,
      [PKG, T, PROVIDER],
    )
    await admin.query(
      `insert into patient_packages
        (id, tenant_id, patient_id, package_id, price_at_sale, sessions_at_sale, paid_amount, created_at)
       values ($1, $2, $3, $4, 5000000, 5, 3000000, $5)`,
      [randomUUID(), T, PATIENT_B, PKG, new Date("2026-11-15T12:00:00+03:30")],
    )
  })

  afterAll(async () => {
    for (const table of [
      "service_records",
      "patient_packages",
      "packages",
      "appointments",
      "patients",
      "service_catalog",
      "providers",
      "users",
      "service_lines",
      "audit_logs",
    ]) {
      await admin.query(`delete from ${table} where tenant_id = $1`, [T]).catch(() => undefined)
    }
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  it("card totals match drilldown row sum", async () => {
    const card = await withTenant(T, (tx) => patientReceivablesBetween(tx, FROM, TO))
    const page = await withTenant(T, (tx) => patientReceivablesDrilldownBetween(tx, FROM, TO))
    expect(page.patientReceivables).toBe(card.patientReceivables)
    expect(page.serviceOutstanding).toBe(card.serviceOutstanding)
    expect(page.packageOutstanding).toBe(card.packageOutstanding)
    expect(page.patientReceivables).toBe(page.serviceOutstanding + page.packageOutstanding)
    expect(page.rows.reduce((s, r) => s + r.remaining, 0)).toBe(card.patientReceivables)
    expect(card.patientReceivables).toBe(12_000_000)
  })
})
