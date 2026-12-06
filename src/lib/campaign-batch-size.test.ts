import { describe, expect, it } from "vitest"
import {
  costPerRecipient,
  estimateBatchCost,
  recipientsAffordable,
  resolveBatchSize,
} from "./campaign-batch-size"

describe("campaign batch size (no fixed 1000 cap)", () => {
  it("costPerRecipient is price × segments", () => {
    expect(costPerRecipient(1000, 2)).toBe(2000)
    expect(costPerRecipient(0, 2)).toBe(0)
  })

  it("recipientsAffordable caps by remaining, not by 1000", () => {
    // 50_000 rials, 1000/part, 1 segment → 50 recipients
    expect(recipientsAffordable(50_000, 1000, 1, 500_000)).toBe(50)
    // multi-part: 3 segments → fewer recipients
    expect(recipientsAffordable(50_000, 1000, 3, 500_000)).toBe(16)
    // remaining smaller than afford
    expect(recipientsAffordable(1_000_000, 1000, 1, 12)).toBe(12)
    // can exceed former 1000 cap when balance allows
    expect(recipientsAffordable(5_000_000, 1000, 1, 10_000)).toBe(5000)
  })

  it("mode count respects remaining and blocks over credit", () => {
    const ok = resolveBatchSize({
      mode: "count",
      customCount: 2500,
      partPriceRials: 100,
      segmentsPerMessage: 1,
      remainingAudience: 3000,
      creditRials: 1_000_000,
    })
    expect(ok.recipients).toBe(2500)
    expect(ok.costRials).toBe(250_000)
    expect(ok.balanceAfterRials).toBe(750_000)
    expect(ok.blockedReason).toBeNull()

    const over = resolveBatchSize({
      mode: "count",
      customCount: 100,
      partPriceRials: 1000,
      segmentsPerMessage: 2,
      remainingAudience: 500,
      creditRials: 1000, // need 200_000
    })
    expect(over.recipients).toBe(0)
    expect(over.blockedReason).toMatch(/اعتبار/)
  })

  it("mode budget sizes from toman/rial purse", () => {
    const r = resolveBatchSize({
      mode: "budget",
      budgetRials: 20_000,
      partPriceRials: 1000,
      segmentsPerMessage: 2,
      remainingAudience: 1000,
      creditRials: 100_000,
    })
    // 20_000 / 2000 = 10
    expect(r.recipients).toBe(10)
    expect(r.costRials).toBe(20_000)
  })

  it("mode balance uses full credit read-only", () => {
    const r = resolveBatchSize({
      mode: "balance",
      partPriceRials: 500,
      segmentsPerMessage: 1,
      remainingAudience: 10_000,
      creditRials: 12_500,
    })
    expect(r.recipients).toBe(25)
    expect(r.balanceAfterRials).toBe(0)
  })

  it("estimateBatchCost null when price unknown", () => {
    expect(estimateBatchCost(10, undefined, 1)).toBeNull()
    expect(estimateBatchCost(10, 100, 2)).toBe(2000)
  })
})
