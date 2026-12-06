import { describe, expect, it } from "vitest"
import { HttpError } from "@/lib/api-utils"
import {
  assertMayClearDeposit,
  assertMayDecideNoShow,
  assertMayRecordDeposit,
  assertSecretaryCannotFinalizePending,
  depositHoldRequestKey,
  depositPaymentReference,
  depositRefundReference,
  depositRefundRequestKey,
  isDepositPaymentReference,
  phaseAfterStatus,
  readDepositCustom,
  writeDepositCustom,
} from "@/lib/cash-deposit"

describe("cash-deposit domain", () => {
  it("builds stable deposit references and uuid keys", () => {
    const id = "11111111-1111-4111-8111-111111111111"
    expect(depositPaymentReference(id)).toBe(`deposit:${id}`)
    expect(depositRefundReference(id)).toBe(`deposit_refund:${id}`)
    expect(isDepositPaymentReference(`deposit:${id}`)).toBe(true)
    expect(isDepositPaymentReference("other")).toBe(false)
    const a = depositRefundRequestKey("tid", id)
    const b = depositRefundRequestKey("tid", id)
    expect(a).toBe(b)
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(depositHoldRequestKey("tid", id)).not.toBe(a)
  })

  it("phaseAfterStatus: cancel → refunded, no_show → pending", () => {
    const held = { phase: "held" as const, amount: 1_000_000 }
    expect(phaseAfterStatus(held, "canceled")).toBe("refunded")
    expect(phaseAfterStatus(held, "no_show")).toBe("pending_no_show")
    expect(phaseAfterStatus(held, "booked")).toBe("held")
    expect(phaseAfterStatus({ phase: "refunded", amount: 1 }, "canceled")).toBe("refunded")
  })

  it("rejects record without method and illegal phases", () => {
    expect(() =>
      assertMayRecordDeposit({ amount: 100, method: null, previous: { phase: "none", amount: 0 } }),
    ).toThrow(HttpError)
    expect(() =>
      assertMayRecordDeposit({
        amount: 100,
        method: "cash",
        previous: { phase: "pending_no_show", amount: 100 },
      }),
    ).toThrow(/انتظار تصمیم/)
  })

  it("blocks secretary clear / finalize while pending no-show", () => {
    const pending = { phase: "pending_no_show" as const, amount: 5_000_000 }
    expect(() => assertMayClearDeposit({ previous: pending, actorIsManager: false })).toThrow(
      /تصمیم مدیر/,
    )
    expect(() =>
      assertSecretaryCannotFinalizePending({
        previous: pending,
        nextPrepaidAmount: 0,
        actorIsManager: false,
      }),
    ).toThrow(HttpError)
    expect(() =>
      assertSecretaryCannotFinalizePending({
        previous: pending,
        nextPrepaidAmount: 0,
        actorIsManager: true,
      }),
    ).not.toThrow()
  })

  it("manager decision requires reason; partial needs amount", () => {
    const pending = { phase: "pending_no_show" as const, amount: 5_000_000 }
    expect(() =>
      assertMayDecideNoShow({
        previous: pending,
        actorIsManager: false,
        outcome: "refund",
        reason: "x",
      }),
    ).toThrow(/مدیر/)
    expect(() =>
      assertMayDecideNoShow({
        previous: pending,
        actorIsManager: true,
        outcome: "refund",
        reason: "   ",
      }),
    ).toThrow(/دلیل/)
    expect(() =>
      assertMayDecideNoShow({
        previous: pending,
        actorIsManager: true,
        outcome: "partial_refund",
        reason: "جزئی",
        amount: 0,
      }),
    ).toThrow(/جزئی/)
    expect(() =>
      assertMayDecideNoShow({
        previous: pending,
        actorIsManager: true,
        outcome: "retain",
        reason: "نگه دار",
      }),
    ).not.toThrow()
  })

  it("same manager decision is idempotent after phase leaves pending", () => {
    const decided = {
      phase: "refunded" as const,
      amount: 5_000_000,
      decision: {
        outcome: "refund" as const,
        reason: "اول",
        by: "mgr",
        at: "2026-11-27T00:00:00.000Z",
      },
    }
    expect(() =>
      assertMayDecideNoShow({
        previous: decided,
        actorIsManager: true,
        outcome: "refund",
        reason: "retry",
      }),
    ).not.toThrow()
    expect(() =>
      assertMayDecideNoShow({
        previous: decided,
        actorIsManager: true,
        outcome: "retain",
        reason: "دیگر",
      }),
    ).toThrow(/قبلاً تصمیم/)
  })

  it("round-trips deposit custom", () => {
    const written = writeDepositCustom(
      { foo: 1 },
      {
        phase: "held",
        amount: 2_000_000,
        method: "pos",
        paymentId: "22222222-2222-4222-8222-222222222222",
      },
    )
    expect(written.foo).toBe(1)
    const read = readDepositCustom(written)
    expect(read.phase).toBe("held")
    expect(read.amount).toBe(2_000_000)
    expect(read.method).toBe("pos")
  })
})
