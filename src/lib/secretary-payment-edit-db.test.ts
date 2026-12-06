/**
 * Real Postgres acceptance for secretary payment-amount edit (LAZ-197 D2).
 * CI: SECRETARY_PAYMENT_EDIT_DB_TEST=local-synthetic-only after migrate.
 * Never closes a real cash register; SMS disabled; synthetic tenant only.
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"
import { withTenant } from "@/db"
import { lockCashDay } from "@/lib/cash-day"
import { schema } from "@/db"

const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (
    process.env.SECRETARY_PAYMENT_EDIT_DB_TEST !== "local-synthetic-only" ||
    !process.env.APP_DATABASE_URL
  ) {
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
const LINE = randomUUID()
const MGR = randomUUID()
const SEC = randomUUID()
const PATIENT = randomUUID()
const PROVIDER = randomUUID()
const SERVICE = randomUUID()
const PKG_CATALOG = randomUUID()

function tehranTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function addDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const utc = Date.UTC(y!, m! - 1, d! + delta, 9, 0, 0)
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(utc))
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

describe.skipIf(!enabled)("secretary payment amount edit D2 (postgres)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let PATCH: typeof import("@/app/api/v1/payments/[id]/route").PATCH
  let DELETE: typeof import("@/app/api/v1/payments/[id]/route").DELETE
  let PKG_PATCH: typeof import("@/app/api/v1/patient-packages/[id]/payments/[paymentId]/route").PATCH
  const today = tehranTodayIso()
  const yesterday = addDaysIso(today, -1)

  const envKeys = ["CASH_SECRETARY_AMOUNT_EDIT", "WALLET_ENABLED"] as const
  const prevEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))

  afterEach(() => {
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k]
      else process.env[k] = prevEnv[k]
    }
  })

  beforeAll(async () => {
    process.env.SESSION_SECRET ??= "vishnu-ci-synthetic-only-session-secret-000000000000"
    await admin.connect()
    await admin.query("insert into tenants (id, name, config) values ($1, 'sec pay edit d2', $2::jsonb)", [
      T,
      JSON.stringify({ cashSecretaryAmountEdit: true }),
    ])
    await admin.query(
      "insert into service_lines (id, tenant_id, code, name) values ($1, $2, 's', 'خط')",
      [LINE, T],
    )
    await admin.query(
      `insert into users (id, tenant_id, name, phone, password_hash, role) values
        ($1, $3, 'mgr', '09000000101', 'x', 'management'),
        ($2, $3, 'sec', '09000000102', 'x', 'secretary')`,
      [MGR, SEC, T],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'P1', $3, 'بیمار')",
      [PATIENT, T, LINE],
    )
    await admin.query(
      "insert into providers (id, tenant_id, name, line_id, type) values ($1, $2, 'پ', $3, 'پزشک')",
      [PROVIDER, T, LINE],
    )
    await admin.query(
      `insert into service_catalog (id, tenant_id, line_id, name, pricing_model, default_price)
       values ($1, $2, $3, 'خدمت', 'fixed', 0)`,
      [SERVICE, T, LINE],
    )
    await admin.query(
      `insert into packages (id, tenant_id, name, price, sessions_total)
       values ($1, $2, 'دوره', 5000000, 5)`,
      [PKG_CATALOG, T],
    )
    ;({ PATCH, DELETE } = await import("@/app/api/v1/payments/[id]/route"))
    ;({ PATCH: PKG_PATCH } = await import(
      "@/app/api/v1/patient-packages/[id]/payments/[paymentId]/route"
    ))
  })

  afterAll(async () => {
    await admin
      .query("alter table patient_wallet_entries disable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)
    for (const table of [
      "audit_logs",
      "patient_wallet_entries",
      "cash_ledger_entries",
      "package_payments",
      "patient_packages",
      "payments",
      "service_records",
      "cash_day_closes",
      "appointments",
      "packages",
      "patients",
      "providers",
      "service_catalog",
      "users",
      "service_lines",
    ]) {
      await admin.query(`delete from ${table} where tenant_id = $1`, [T]).catch(() => undefined)
    }
    await admin
      .query("alter table patient_wallet_entries enable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  async function seedAppointment(dayIso: string): Promise<string> {
    const id = randomUUID()
    await admin.query(
      `insert into appointments
        (id, tenant_id, patient_id, provider_id, starts_at, ends_at, status, prepaid_amount)
       values ($1, $2, $3, $4, $5, $6, 'done', 0)`,
      [id, T, PATIENT, PROVIDER, `${dayIso}T10:00:00+03:30`, `${dayIso}T10:30:00+03:30`],
    )
    return id
  }

  async function seedPayment(input: {
    appointmentId: string
    amount: number
    dayIso: string
    reference?: string | null
    kind?: "payment" | "discount" | "refund"
    method?: string | null
  }): Promise<string> {
    const id = randomUUID()
    const kind = input.kind ?? "payment"
    const method = kind === "discount" ? null : (input.method ?? "pos")
    await admin.query(
      `insert into payments
        (id, tenant_id, appointment_id, kind, method, amount, reference, created_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        T,
        input.appointmentId,
        kind,
        method,
        input.amount,
        input.reference ?? null,
        SEC,
        `${input.dayIso}T12:00:00+03:30`,
      ],
    )
    return id
  }

  async function seedPackagePayment(dayIso: string, amount: number): Promise<{ pkgId: string; payId: string }> {
    const pkgId = randomUUID()
    const payId = randomUUID()
    await admin.query(
      `insert into patient_packages
        (id, tenant_id, patient_id, package_id, price_at_sale, sessions_at_sale, paid_amount)
       values ($1, $2, $3, $4, 5000000, 5, $5)`,
      [pkgId, T, PATIENT, PKG_CATALOG, amount],
    )
    await admin.query(
      `insert into package_payments
        (id, tenant_id, patient_package_id, kind, method, amount, created_by, created_at)
       values ($1, $2, $3, 'payment', 'pos', $4, $5, $6)`,
      [payId, T, pkgId, amount, SEC, `${dayIso}T12:00:00+03:30`],
    )
    return { pkgId, payId }
  }

  async function setTenantConfig(patch: Record<string, unknown>) {
    const cur = await admin.query<{ config: Record<string, unknown> }>(
      "select config from tenants where id = $1",
      [T],
    )
    const next = { ...(cur.rows[0]?.config ?? {}), ...patch }
    await admin.query("update tenants set config = $2::jsonb where id = $1", [T, JSON.stringify(next)])
  }

  async function walletBal() {
    const r = await admin.query<{ b: string }>(
      `select coalesce(sum(amount),0)::text as b from patient_wallet_entries where patient_id = $1`,
      [PATIENT],
    )
    return Number(r.rows[0]?.b)
  }

  async function adjustCount(appointmentId: string) {
    const r = await admin.query<{ n: number }>(
      `select count(*)::int as n from patient_wallet_entries
       where appointment_id = $1 and kind = 'adjust'`,
      [appointmentId],
    )
    return r.rows[0]?.n ?? 0
  }

  async function patchPayment(id: string, body: Record<string, unknown>) {
    return PATCH(
      new Request(`http://localhost/api/v1/payments/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    )
  }

  it("S1: repeated edits keep wallet exact (300→200→300→200); replay no-op", async () => {
    delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    delete process.env.WALLET_ENABLED
    await setTenantConfig({
      cashSecretaryAmountEdit: true,
      walletEnabledAt: "2020-01-01T00:00:00.000Z",
    })
    // Isolate other test topups on this patient
    await admin
      .query("alter table patient_wallet_entries disable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)
    await admin.query("delete from patient_wallet_entries where patient_id = $1", [PATIENT])
    await admin
      .query("alter table patient_wallet_entries enable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)

    const appt = await seedAppointment(today)
    const pay = await seedPayment({
      appointmentId: appt,
      amount: 300_000,
      dayIso: today,
      reference: `deposit:${appt}`,
    })
    await admin.query(
      `insert into patient_wallet_entries
        (id, tenant_id, patient_id, kind, amount, appointment_id, created_by, idempotency_key)
       values ($1, $2, $3, 'topup', 300000, $4, $5, $6)`,
      [randomUUID(), T, PATIENT, appt, MGR, randomUUID()],
    )
    state.session = { uid: SEC, tid: T, role: "secretary", lineId: null, exp: 9999999999 }

    const steps = [200_000, 300_000, 200_000] as const
    let prevAdjusts = 0
    for (const amount of steps) {
      const res = await patchPayment(pay, { amount })
      expect(res.status).toBe(200)
      expect(await walletBal()).toBe(amount)
      const n = await adjustCount(appt)
      expect(n).toBe(prevAdjusts + 1)
      prevAdjusts = n
      const row = await admin.query<{ amount: string }>(
        "select amount::text as amount from payments where id = $1",
        [pay],
      )
      expect(Number(row.rows[0]?.amount)).toBe(amount)
    }

    const replay = await patchPayment(pay, { amount: 200_000 })
    expect(replay.status).toBe(200)
    expect(await walletBal()).toBe(200_000)
    expect(await adjustCount(appt)).toBe(prevAdjusts)
  })

  it("S2: closed day rejects; race with exclusive close never commits on closed day", async () => {
    delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    await setTenantConfig({ cashSecretaryAmountEdit: true, walletEnabledAt: false })
    state.session = { uid: SEC, tid: T, role: "secretary", lineId: null, exp: 9999999999 }

    // (a) already closed
    const closedAppt = await seedAppointment(yesterday)
    const closedPay = await seedPayment({
      appointmentId: closedAppt,
      amount: 100_000,
      dayIso: yesterday,
    })
    await admin.query(
      `insert into cash_day_closes (id, tenant_id, day, closed_by, created_at)
       values ($1, $2, $3, $4, now())
       on conflict do nothing`,
      [randomUUID(), T, yesterday, MGR],
    )
    // unique on tenant+day — use upsert safely
    await admin.query(
      `insert into cash_day_closes (id, tenant_id, day, closed_by, created_at)
       select $1, $2, $3, $4, now()
       where not exists (
         select 1 from cash_day_closes where tenant_id = $2 and day = $3 and reopened_at is null
       )`,
      [randomUUID(), T, yesterday, MGR],
    )
    const a = await patchPayment(closedPay, { amount: 90_000 })
    expect(a.status).toBe(403)
    expect(
      Number(
        (
          await admin.query<{ amount: string }>("select amount::text as amount from payments where id = $1", [
            closedPay,
          ])
        ).rows[0]?.amount,
      ),
    ).toBe(100_000)

    const { pkgId, payId: pkgPay } = await seedPackagePayment(yesterday, 80_000)
    // stamp package payment onto yesterday (already done) — close already there
    const pkgRes = await PKG_PATCH(
      new Request(`http://localhost/api/v1/patient-packages/${pkgId}/payments/${pkgPay}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: 70_000 }),
      }),
      { params: Promise.resolve({ id: pkgId, paymentId: pkgPay }) },
    )
    expect(pkgRes.status).toBe(403)

    // (b) race: exclusive close holds lock first; edit waits then sees closed
    const raceAppt = await seedAppointment(today)
    const racePay = await seedPayment({ appointmentId: raceAppt, amount: 150_000, dayIso: today })
    await admin.query(`delete from cash_day_closes where tenant_id = $1 and day = $2`, [T, today])

    let editStatus = 0
    await Promise.all([
      withTenant(T, async (tx) => {
        await lockCashDay(tx, T, today, false)
        await tx.insert(schema.cashDayCloses).values({
          tenantId: T,
          day: today,
          closedBy: MGR,
        })
        await sleep(250)
      }),
      (async () => {
        await sleep(40)
        const res = await patchPayment(racePay, { amount: 140_000 })
        editStatus = res.status
      })(),
    ])
    expect(editStatus).toBe(403)
    expect(
      Number(
        (
          await admin.query<{ amount: string }>("select amount::text as amount from payments where id = $1", [
            racePay,
          ])
        ).rows[0]?.amount,
      ),
    ).toBe(150_000)
    const audits = await admin.query(
      `select 1 from audit_logs where tenant_id = $1 and entity_id = $2 and action = 'update'`,
      [T, racePay],
    )
    expect(audits.rowCount).toBe(0)

    await admin.query(
      `update cash_day_closes set reopened_at = now(), reopened_by = $2
       where tenant_id = $1 and day = $3 and reopened_at is null`,
      [T, MGR, today],
    )
  })

  it("S3: secretary amount-only; manager keeps full edit; DELETE 403", async () => {
    delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    await setTenantConfig({ cashSecretaryAmountEdit: true, walletEnabledAt: false })
    // today must be open
    await admin.query(
      `update cash_day_closes set reopened_at = now(), reopened_by = $2
       where tenant_id = $1 and day = $3 and reopened_at is null`,
      [T, MGR, today],
    )

    const appt = await seedAppointment(today)
    const pay = await seedPayment({ appointmentId: appt, amount: 250_000, dayIso: today })
    const disc = await seedPayment({
      appointmentId: appt,
      amount: 10_000,
      dayIso: today,
      kind: "discount",
      method: null,
    })
    const refund = await seedPayment({
      appointmentId: appt,
      amount: 5_000,
      dayIso: today,
      kind: "refund",
      method: "pos",
    })

    state.session = { uid: SEC, tid: T, role: "secretary", lineId: null, exp: 9999999999 }
    expect((await patchPayment(pay, { amount: 240_000, method: "cash" })).status).toBe(403)
    expect((await patchPayment(pay, { amount: 240_000, note: "x" })).status).toBe(403)
    expect((await patchPayment(pay, { method: "transfer" })).status).toBe(403)
    expect((await patchPayment(disc, { amount: 9_000 })).status).toBe(403)
    expect((await patchPayment(refund, { amount: 4_000 })).status).toBe(403)
    expect(
      Number(
        (
          await admin.query<{ amount: string }>("select amount::text as amount from payments where id = $1", [
            pay,
          ])
        ).rows[0]?.amount,
      ),
    ).toBe(250_000)

    const ok = await patchPayment(pay, { amount: 240_000 })
    expect(ok.status).toBe(200)
    const audits = await admin.query<{ user_id: string; diff: { after?: { amount?: number } } }>(
      `select user_id, diff from audit_logs
       where tenant_id = $1 and entity = 'payment' and entity_id = $2 and action = 'update'
       order by created_at desc limit 1`,
      [T, pay],
    )
    expect(audits.rows[0]?.user_id).toBe(SEC)
    expect(audits.rows[0]?.diff?.after?.amount).toBe(240_000)

    state.session = { uid: MGR, tid: T, role: "management", lineId: null, exp: 9999999999 }
    const mgr = await patchPayment(pay, { amount: 230_000, method: "transfer" })
    expect(mgr.status).toBe(200)
    const row = await admin.query<{ amount: string; method: string }>(
      "select amount::text as amount, method from payments where id = $1",
      [pay],
    )
    expect(Number(row.rows[0]?.amount)).toBe(230_000)
    expect(row.rows[0]?.method).toBe("transfer")

    state.session = { uid: SEC, tid: T, role: "secretary", lineId: null, exp: 9999999999 }
    const del = await DELETE(new Request(`http://localhost/api/v1/payments/${pay}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: pay }),
    })
    expect(del.status).toBe(403)
  })
})
