/**
 * C3-fix: payment_receipt retired — never enqueue/send.
 * Real Postgres after migrate (`SMS_POLICY_DB_TEST=local-synthetic-only`).
 * Fetch mocked & counted. SMS_PROVIDER=disabled — never network.
 */
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"
import {
  RETIRED_SMS_KIND_ERROR,
  assertSmsOutboxKindWritable,
  smsKindLabelFa,
} from "./sms-kinds"
import { deliverSmsDispatchRows, type PreparedSmsDispatchRow } from "./sms-dispatch"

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

describe.skipIf(!enabled)("payment_receipt retired (postgres S1/S2)", () => {
  const admin = new Client({ connectionString: adminUrl })
  let paymentsPOST: typeof import("@/app/api/v1/payments/route").POST
  let fetchMock: ReturnType<typeof vi.fn>

  afterEach(() => {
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
    // Even with auto_enabled.payment_receipt=true, receipt must never queue.
    await admin.query(
      `insert into tenants (id, name, config) values ($1, 'sms receipt retired', $2::jsonb)`,
      [
        T,
        JSON.stringify({
          sms: {
            service_line: "3000100",
            auto_enabled: { payment_receipt: true },
          },
        }),
      ],
    )
    await admin.query(
      `insert into users (id, tenant_id, name, phone, password_hash, role, is_owner)
       values ($1, $2, 'مدیر', '09000000994', 'x', 'management', true)`,
      [USER, T],
    )
    await admin.query(
      `insert into patients (id, tenant_id, name, phone, code, origin_line_id, file_status)
       values ($1, $2, 'بیمار رسید', '09120000510', 'PR-R', null, 'complete')`,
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
    paymentsPOST = (await import("@/app/api/v1/payments/route")).POST
  })

  afterAll(async () => {
    await admin.query("delete from audit_logs where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from sms_outbox where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from cash_ledger_entries where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from payments where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from appointments where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from patients where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from users where tenant_id = $1", [T]).catch(() => undefined)
    await admin.query("delete from tenants where id = $1", [T]).catch(() => undefined)
    await admin.end()
  })

  async function postPayment(smsReceipt: boolean) {
    return paymentsPOST(
      new Request("http://localhost/api/v1/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          patientId: PATIENT,
          kind: "payment",
          method: "pos",
          amount: 100_000,
          smsReceipt,
        }),
      }),
      {},
    )
  }

  async function receiptCount() {
    const { rows } = await admin.query<{ n: string }>(
      `select count(*)::text as n from sms_outbox
       where tenant_id = $1 and kind = 'payment_receipt'`,
      [T],
    )
    return Number(rows[0]?.n ?? 0)
  }

  it("S1: no path creates payment_receipt; direct insert blocked; fetch=0", async () => {
    process.env.SMS_PROVIDER = "disabled"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const withFlag = await postPayment(true)
    expect(withFlag.status).toBe(201)
    expect(await receiptCount()).toBe(0)

    const without = await postPayment(false)
    expect(without.status).toBe(201)
    expect(await receiptCount()).toBe(0)

    expect(() => assertSmsOutboxKindWritable("payment_receipt")).toThrow(RETIRED_SMS_KIND_ERROR)
    expect(fetchMock).toHaveBeenCalledTimes(0)
  })

  it("S2: legacy rows label + dispatcher fails queued without send", async () => {
    process.env.SMS_PROVIDER = "ssmss"
    process.env.SMS_API_KEY = "ci-synthetic-only"
    process.env.SMS_SENDER = "3000100"
    process.env.SMS_SEND_ENABLED = "true"
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const ids = {
      sent: randomUUID(),
      failed: randomUUID(),
      queued: randomUUID(),
    }
    for (const [status, id] of Object.entries(ids)) {
      await admin.query(
        `insert into sms_outbox
          (id, tenant_id, kind, to_phone, body, line_number, status, created_by)
         values ($1, $2, 'payment_receipt', '09120000510', 'legacy receipt', '3000100', $3, $4)`,
        [id, T, status, USER],
      )
    }

    expect(smsKindLabelFa("payment_receipt")).toBe("رسید (قدیمی)")
    expect(smsKindLabelFa("payment_receipt").trim().length).toBeGreaterThan(0)

    const { rows: listed } = await admin.query<{ kind: string; status: string }>(
      `select kind, status from sms_outbox where tenant_id = $1 and kind = 'payment_receipt' order by status`,
      [T],
    )
    expect(listed).toHaveLength(3)
    for (const row of listed) {
      expect(smsKindLabelFa(row.kind)).toBe("رسید (قدیمی)")
    }

    const prepared: PreparedSmsDispatchRow[] = [
      {
        id: ids.queued,
        kind: "payment_receipt",
        toPhone: "09120000510",
        body: "legacy receipt",
        recallId: null,
        campaignId: null,
        lineNumber: "3000100",
        status: "sending",
        updatedAt: new Date().toISOString(),
        sender: "3000100",
        parts: 1,
      },
    ]

    let rejectedError: string | null = null
    const result = await deliverSmsDispatchRows(prepared, {
      onAccepted: async () => undefined,
      onRejected: async (_rows, error) => {
        rejectedError = error
      },
    })
    expect(result.sent).toBe(0)
    expect(result.failed).toBe(1)
    expect(rejectedError).toBe(RETIRED_SMS_KIND_ERROR)
    expect(fetchMock).toHaveBeenCalledTimes(0)

    await admin.query(
      `update sms_outbox set status = 'failed', error = $2 where id = $1`,
      [ids.queued, RETIRED_SMS_KIND_ERROR],
    )
    const { rows: after } = await admin.query<{ status: string; error: string | null }>(
      `select status, error from sms_outbox where id = $1`,
      [ids.queued],
    )
    expect(after[0]?.status).toBe("failed")
    expect(after[0]?.error).toBe(RETIRED_SMS_KIND_ERROR)
  })
})
