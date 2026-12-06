import { describe, expect, it } from "vitest"
import {
  paymentEditWalletIdempotencyKey,
  paymentFundsWalletCredit,
} from "@/lib/payment-edit-wallet"

describe("payment-edit-wallet", () => {
  it("only deposit-rail payments fund wallet credit", () => {
    expect(paymentFundsWalletCredit("deposit:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe(true)
    expect(paymentFundsWalletCredit("deposit_refund:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe(
      false,
    )
    expect(paymentFundsWalletCredit(null)).toBe(false)
    expect(paymentFundsWalletCredit("other")).toBe(false)
  })

  it("idempotency key is stable for the same sequence token and differs across edits", () => {
    const a = paymentEditWalletIdempotencyKey("t", "p", "2026-01-01T00:00:00.000Z", 300_000, 200_000)
    const b = paymentEditWalletIdempotencyKey("t", "p", "2026-01-01T00:00:00.000Z", 300_000, 200_000)
    const c = paymentEditWalletIdempotencyKey("t", "p", "2026-01-01T00:00:01.000Z", 300_000, 200_000)
    const d = paymentEditWalletIdempotencyKey("t", "p", "2026-01-01T00:00:02.000Z", 300_000, 200_000)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(c).not.toBe(d)
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })
})
