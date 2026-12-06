import { describe, expect, it } from "vitest"
import {
  paymentEditActorGate,
  assertPaymentDeleteAllowed,
  assertSecretaryAmountOnlyPatch,
  SECRETARY_AMOUNT_ONLY,
} from "@/lib/payment-edit-auth"
import { HttpError } from "@/lib/api-utils"

describe("paymentEditActorGate", () => {
  it("manager always wins", () => {
    expect(
      paymentEditActorGate({ role: "management", uid: "u" }, { cashSecretaryAmountEdit: true }),
    ).toEqual({ manager: true, secretaryEdit: false })
  })

  it("secretary only when flag ON", () => {
    expect(paymentEditActorGate({ role: "secretary", uid: "u" }, {})).toEqual({
      manager: false,
      secretaryEdit: false,
    })
    expect(
      paymentEditActorGate({ role: "secretary", uid: "u" }, { cashSecretaryAmountEdit: true }),
    ).toEqual({ manager: false, secretaryEdit: true })
  })

  it("baryon management token is not human manager for delete", () => {
    expect(() => assertPaymentDeleteAllowed({ role: "management", uid: null })).toThrow(HttpError)
    expect(() => assertPaymentDeleteAllowed({ role: "secretary", uid: "u" })).toThrow(HttpError)
  })
})

describe("assertSecretaryAmountOnlyPatch", () => {
  const gate = { manager: false, secretaryEdit: true as const }

  it("allows amount-only on payment kind", () => {
    expect(() =>
      assertSecretaryAmountOnlyPatch({ gate, kind: "payment", body: { amount: 100 } }),
    ).not.toThrow()
  })

  it("rejects method, note, discount, refund, and mixed fields", () => {
    for (const body of [
      { amount: 100, method: "cash" },
      { amount: 100, note: "x" },
      { method: "pos" },
      { amount: 100, cashDay: "2026-01-01" },
    ]) {
      expect(() => assertSecretaryAmountOnlyPatch({ gate, kind: "payment", body })).toThrow(
        HttpError,
      )
    }
    expect(() =>
      assertSecretaryAmountOnlyPatch({ gate, kind: "discount", body: { amount: 100 } }),
    ).toThrow(SECRETARY_AMOUNT_ONLY)
    expect(() =>
      assertSecretaryAmountOnlyPatch({ gate, kind: "refund", body: { amount: 100 } }),
    ).toThrow(SECRETARY_AMOUNT_ONLY)
  })

  it("no-ops for manager gate", () => {
    expect(() =>
      assertSecretaryAmountOnlyPatch({
        gate: { manager: true, secretaryEdit: false },
        kind: "discount",
        body: { amount: 1, method: "pos" },
      }),
    ).not.toThrow()
  })
})
