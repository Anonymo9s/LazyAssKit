/**
 * Real Postgres checks for wallet immutability / uniqueness / concurrent overdraft.
 * Runs in CI after migrate (`WALLET_DB_TEST=local-synthetic-only`). Skipped in plain `npm test`.
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const adminUrl = process.env.DATABASE_URL ?? ""
const enabled = (() => {
  if (process.env.WALLET_DB_TEST !== "local-synthetic-only" || !process.env.APP_DATABASE_URL) {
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
const PATIENT = randomUUID()
const PATIENT2 = randomUUID()
const PATIENT_RACE = randomUUID()
const USER = randomUUID()

describe.skipIf(!enabled)("patient wallet postgres guards", () => {
  const admin = new Client({ connectionString: adminUrl })

  beforeAll(async () => {
    await admin.connect()
    await admin.query("insert into tenants (id, name) values ($1, 'wallet db test')", [T])
    await admin.query(
      "insert into service_lines (id, tenant_id, code, name) values ($1, $2, 'w', 'wallet')",
      [LINE, T],
    )
    await admin.query(
      "insert into users (id, tenant_id, name, phone, password_hash, role) values ($1, $2, 'w', '09000000099', 'x', 'management')",
      [USER, T],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'W1', $3, 'w1')",
      [PATIENT, T, LINE],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'W2', $3, 'w2')",
      [PATIENT2, T, LINE],
    )
    await admin.query(
      "insert into patients (id, tenant_id, code, origin_line_id, name) values ($1, $2, 'W3', $3, 'w3')",
      [PATIENT_RACE, T, LINE],
    )
  })

  afterAll(async () => {
    // Append-only trigger blocks DELETE — disable for synthetic cleanup only.
    await admin
      .query("alter table patient_wallet_entries disable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)
    await admin.query("delete from patient_wallet_entries where tenant_id = $1", [T]).catch(() => undefined)
    await admin
      .query("alter table patient_wallet_entries enable trigger patient_wallet_entries_no_mutate")
      .catch(() => undefined)
    await admin.query("delete from patients where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from service_lines where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  it("rejects UPDATE of amount (immutability trigger)", async () => {
    const id = randomUUID()
    const key = randomUUID()
    await admin.query(
      `insert into patient_wallet_entries
        (id, tenant_id, patient_id, kind, amount, created_by, idempotency_key)
       values ($1, $2, $3, 'topup', 1000, $4, $5)`,
      [id, T, PATIENT, USER, key],
    )
    await expect(
      admin.query(`update patient_wallet_entries set amount = 1 where id = $1`, [id]),
    ).rejects.toThrow(/append-only|immutable/i)
  })

  it("unique idempotency per tenant", async () => {
    const key = randomUUID()
    await admin.query(
      `insert into patient_wallet_entries
        (tenant_id, patient_id, kind, amount, created_by, idempotency_key)
       values ($1, $2, 'topup', 500, $3, $4)`,
      [T, PATIENT, USER, key],
    )
    await expect(
      admin.query(
        `insert into patient_wallet_entries
          (tenant_id, patient_id, kind, amount, created_by, idempotency_key)
         values ($1, $2, 'topup', 500, $3, $4)`,
        [T, PATIENT2, USER, key],
      ),
    ).rejects.toThrow(/unique|duplicate/i)
  })

  it("concurrent overdraft: at most one debit succeeds when balance is tight", async () => {
    // Dedicated patient with exactly 1000 — prior tests must not leave residual balance here.
    const topKey = randomUUID()
    await admin.query(
      `insert into patient_wallet_entries
        (tenant_id, patient_id, kind, amount, created_by, idempotency_key)
       values ($1, $2, 'topup', 1000, $3, $4)`,
      [T, PATIENT_RACE, USER, topKey],
    )
    const starting = await admin.query(
      `select coalesce(sum(amount),0)::bigint as b from patient_wallet_entries where patient_id = $1`,
      [PATIENT_RACE],
    )
    expect(Number(starting.rows[0].b)).toBe(1000)

    const attempt = async (key: string) => {
      const c = new Client({ connectionString: adminUrl })
      await c.connect()
      try {
        await c.query("begin")
        await c.query("select id from patients where id = $1 for update", [PATIENT_RACE])
        const bal = await c.query(
          `select coalesce(sum(amount),0)::bigint as b from patient_wallet_entries where patient_id = $1`,
          [PATIENT_RACE],
        )
        const balance = Number(bal.rows[0].b)
        if (balance < 1000) {
          await c.query("rollback")
          return "rejected"
        }
        await c.query(
          `insert into patient_wallet_entries
            (tenant_id, patient_id, kind, amount, created_by, idempotency_key)
           values ($1, $2, 'apply', -1000, $3, $4)`,
          [T, PATIENT_RACE, USER, key],
        )
        await c.query("commit")
        return "ok"
      } catch {
        await c.query("rollback").catch(() => undefined)
        return "error"
      } finally {
        await c.end()
      }
    }

    const results = await Promise.all([attempt(randomUUID()), attempt(randomUUID())])
    const oks = results.filter((r) => r === "ok").length
    expect(oks).toBe(1)
    const final = await admin.query(
      `select coalesce(sum(amount),0)::bigint as b from patient_wallet_entries where patient_id = $1`,
      [PATIENT_RACE],
    )
    expect(Number(final.rows[0].b)).toBe(0)
  })
})
