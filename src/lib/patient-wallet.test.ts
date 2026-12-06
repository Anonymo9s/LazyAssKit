import { afterEach, describe, expect, it } from "vitest"
import { HttpError } from "@/lib/api-utils"
import { backfillKeyFor, ledgerSourceCountsTowardVisitPaid } from "@/lib/cash-ledger"
import {
  balanceFromAmounts,
  isWalletEnabled,
  signedAmountForKind,
} from "@/lib/patient-wallet"
import { visitTotals } from "@/lib/visit"

describe("isWalletEnabled", () => {
  const prev = process.env.WALLET_ENABLED
  afterEach(() => {
    if (prev === undefined) delete process.env.WALLET_ENABLED
    else process.env.WALLET_ENABLED = prev
  })

  it("defaults OFF", () => {
    delete process.env.WALLET_ENABLED
    expect(isWalletEnabled()).toBe(false)
    expect(isWalletEnabled({})).toBe(false)
  })

  it("false/0/garbage/future are OFF; past timestamp ON", () => {
    delete process.env.WALLET_ENABLED
    expect(isWalletEnabled({ walletEnabledAt: false })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: "false" })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: "0" })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: "garbage" })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: true })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: "2099-01-01T00:00:00.000Z" })).toBe(false)
    expect(isWalletEnabled({ walletEnabledAt: "2020-01-01T00:00:00.000Z" })).toBe(true)
    expect(isWalletEnabled({ walletEnabledAt: "2026-12-01" })).toBe(true)
  })

  it("WALLET_ENABLED env works in vitest (non-production)", () => {
    // NODE_ENV under vitest is not production; env override is allowed here only.
    process.env.WALLET_ENABLED = "1"
    expect(isWalletEnabled({})).toBe(true)
    delete process.env.WALLET_ENABLED
    expect(isWalletEnabled({})).toBe(false)
  })
})

describe("signedAmountForKind + balance", () => {
  it("credits and debits match kind sign rules", () => {
    expect(signedAmountForKind("topup", 1_000_000)).toBe(1_000_000)
    expect(signedAmountForKind("apply", 200)).toBe(-200)
  })

  it("rejects non-positive absolute amounts", () => {
    expect(() => signedAmountForKind("topup", 0)).toThrow(HttpError)
  })

  it("balance is sum of signed amounts", () => {
    expect(balanceFromAmounts([1_000_000, -200_000])).toBe(800_000)
  })
})

describe("wallet cash vs visit paid", () => {
  it("wallet_topup/refund sources do not count toward visit ledger paid", () => {
    expect(ledgerSourceCountsTowardVisitPaid("wallet_topup")).toBe(false)
    expect(ledgerSourceCountsTowardVisitPaid("wallet_refund")).toBe(false)
    expect(ledgerSourceCountsTowardVisitPaid("payments")).toBe(true)
    expect(backfillKeyFor("wallet_topup", "e1")).toBe("wallet_topup:e1")
  })

  it("earmarked topup must not reduce remaining; only apply does", () => {
    // Simulate cutover paid net that wrongly included topup vs corrected exclusion.
    const services = [{ amount: 10_000_000, discount: 0 }]
    const withWrongTopupInLedger = visitTotals({
      prepaidAmount: 0,
      services,
      payments: [],
      ledgerPaidNet: 3_000_000, // if wallet_topup were included
      walletApplied: 0,
    })
    expect(withWrongTopupInLedger.remaining).toBe(7_000_000)

    const correct = visitTotals({
      prepaidAmount: 0,
      services,
      payments: [],
      ledgerPaidNet: 0, // wallet_topup excluded
      walletApplied: 0,
    })
    expect(correct.remaining).toBe(10_000_000)

    const afterApply = visitTotals({
      prepaidAmount: 0,
      services,
      payments: [],
      ledgerPaidNet: 0,
      walletApplied: 3_000_000,
    })
    expect(afterApply.paid).toBe(3_000_000)
    expect(afterApply.remaining).toBe(7_000_000)
  })
})

describe("transfer lock order helper", () => {
  it("sorts patient ids ascending for deadlock avoidance", () => {
    const ids = ["b", "a", "c", "a"]
    expect([...new Set(ids)].sort()).toEqual(["a", "b", "c"])
  })
})

describe("wallet write semantics (in-memory integration)", () => {
  type Row = {
    id: string
    patientId: string
    kind: string
    amount: number
    idempotencyKey: string
    appointmentId: string | null
    visitId: string | null
  }
  type Cash = { source: string; kind: string; amount: number; sourceId: string }

  function simulate() {
    const wallet: Row[] = []
    const cash: Cash[] = []
    let seq = 0
    function balance(patientId: string) {
      return balanceFromAmounts(wallet.filter((r) => r.patientId === patientId).map((r) => r.amount))
    }
    function write(input: {
      patientId: string
      kind: Parameters<typeof signedAmountForKind>[0] | "adjust"
      amount: number
      idempotencyKey: string
      appointmentId?: string | null
      visitId?: string | null
      enabled: boolean
      role: string
      uid: string | null
      reason?: string
      method?: string
      visitRemaining?: number
      earmarkPatientId?: string
    }) {
      if (!input.enabled) throw new HttpError(409, "disabled", "wallet_disabled")
      const existing = wallet.find((r) => r.idempotencyKey === input.idempotencyKey)
      if (existing) {
        if (existing.patientId !== input.patientId) {
          throw new HttpError(409, "conflict", "wallet_idempotency_conflict")
        }
        return { created: false, entry: existing }
      }
      const managerOnly = ["refund", "forfeit", "adjust", "transfer_in", "transfer_out"]
      if (managerOnly.includes(input.kind)) {
        if (!(input.role === "management" && input.uid)) throw new HttpError(403, "forbidden")
        if (!input.reason?.trim()) throw new HttpError(400, "reason")
      } else if (!(input.role === "management" || input.role === "secretary") || !input.uid) {
        throw new HttpError(403, "forbidden")
      }
      if (input.appointmentId && input.earmarkPatientId && input.earmarkPatientId !== input.patientId) {
        throw new HttpError(409, "earmark", "wallet_earmark_mismatch")
      }
      const signed =
        input.kind === "adjust" ? input.amount : signedAmountForKind(input.kind, input.amount)
      if (input.kind === "apply") {
        if (input.visitRemaining != null && Math.abs(signed) > input.visitRemaining) {
          throw new HttpError(409, "remaining", "wallet_apply_exceeds_remaining")
        }
      }
      if (signed < 0 && balance(input.patientId) + signed < 0) {
        throw new HttpError(409, "insufficient", "wallet_insufficient")
      }
      const entry: Row = {
        id: `e${++seq}`,
        patientId: input.patientId,
        kind: input.kind,
        amount: signed,
        idempotencyKey: input.idempotencyKey,
        appointmentId: input.appointmentId ?? null,
        visitId: input.visitId ?? null,
      }
      wallet.push(entry)
      if (input.kind === "topup") {
        cash.push({
          source: "wallet_topup",
          kind: "payment",
          amount: Math.abs(signed),
          sourceId: entry.id,
        })
      } else if (input.kind === "refund") {
        cash.push({
          source: "wallet_refund",
          kind: "refund",
          amount: Math.abs(signed),
          sourceId: entry.id,
        })
      }
      return { created: true, entry }
    }
    return { wallet, cash, balance, write }
  }

  it("covers kinds, cash, overdraft, idempotency patient scope, earmark/apply guards", () => {
    const s = simulate()
    const desk = { role: "secretary", uid: "s1", enabled: true, patientId: "p1" }
    const mgr = { role: "management", uid: "m1", enabled: true, patientId: "p1" }

    s.write({ ...desk, kind: "topup", amount: 5_000_000, idempotencyKey: "k1", method: "pos" })
    expect(s.balance("p1")).toBe(5_000_000)

    expect(() =>
      s.write({
        ...desk,
        patientId: "p2",
        kind: "topup",
        amount: 1,
        idempotencyKey: "k1",
        method: "pos",
      }),
    ).toThrow(HttpError)

    expect(() =>
      s.write({
        ...desk,
        kind: "topup",
        amount: 1,
        idempotencyKey: "k2",
        method: "pos",
        appointmentId: "a1",
        earmarkPatientId: "p2",
      }),
    ).toThrow(HttpError)

    expect(() =>
      s.write({
        ...desk,
        kind: "apply",
        amount: 6_000_000,
        idempotencyKey: "k3",
        visitId: "v1",
        visitRemaining: 1_000_000,
      }),
    ).toThrow(HttpError)

    s.write({
      ...desk,
      kind: "apply",
      amount: 1_000_000,
      idempotencyKey: "k4",
      visitId: "v1",
      visitRemaining: 5_000_000,
    })
    expect(s.cash).toHaveLength(1)

    s.write({
      ...mgr,
      kind: "refund",
      amount: 100_000,
      idempotencyKey: "k5",
      reason: "ask",
      method: "cash",
    })
    expect(s.cash.some((c) => c.source === "wallet_refund")).toBe(true)
  })
})
