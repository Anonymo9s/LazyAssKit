import { describe, expect, it } from "vitest"
import { assertPaymentReplay, paymentRequest } from "./payment-request"
const key = "11111111-1111-4111-8111-111111111111"
const request = (value?: string) => new Request("http://localhost/pay", { headers: value === undefined ? {} : { "Idempotency-Key": value } })
describe("payment retry identity", () => {
  it("keeps legacy clients compatible and validates explicit keys", () => {
    expect(paymentRequest(request(), {})).toBeNull()
    expect(() => paymentRequest(request(""), {})).toThrow()
    expect(() => paymentRequest(request("not-a-uuid"), {})).toThrow()
  })
  it("binds a key to the exact validated operation", () => {
    const one = paymentRequest(request(key), { amount: 100 })!
    expect(one).toEqual(paymentRequest(request(key), { amount: 100 }))
    expect(one.hash).not.toBe(paymentRequest(request(key), { amount: 101 })!.hash)
    expect(() => assertPaymentReplay({ requestHash: one.hash, createdBy: "actor" }, one.hash, "actor")).not.toThrow()
    expect(() => assertPaymentReplay({ requestHash: one.hash, createdBy: "actor" }, one.hash, "other")).toThrow()
    expect(() => assertPaymentReplay({ requestHash: one.hash, createdBy: "actor" }, "changed", "actor")).toThrow()
  })
})
