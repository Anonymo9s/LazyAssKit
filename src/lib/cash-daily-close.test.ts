import { afterEach, describe, expect, it } from "vitest"
import {
  closeBucketVariance,
  closeReconcileBuckets,
  isCashDailyClose,
  isTillMethod,
  needsCloseVarianceReason,
} from "@/lib/cash-daily-close"
import { isCashLedgerCutover } from "@/lib/cash-ledger"

describe("isCashDailyClose", () => {
  const prev = process.env.CASH_DAILY_CLOSE
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_DAILY_CLOSE
    else process.env.CASH_DAILY_CLOSE = prev
  })

  it("defaults OFF when config omitted and env unset", () => {
    delete process.env.CASH_DAILY_CLOSE
    expect(isCashDailyClose()).toBe(false)
    expect(isCashDailyClose({})).toBe(false)
    expect(isCashDailyClose({ cashDailyClose: false })).toBe(false)
  })

  it("turns ON from tenant config truthy", () => {
    delete process.env.CASH_DAILY_CLOSE
    expect(isCashDailyClose({ cashDailyClose: true })).toBe(true)
    expect(isCashDailyClose({ cashDailyClose: 1 })).toBe(true)
    expect(isCashDailyClose({ cashDailyClose: "true" })).toBe(true)
    expect(isCashDailyClose({ cashDailyClose: "1" })).toBe(true)
  })

  it("env 0/false forces OFF even if config true", () => {
    process.env.CASH_DAILY_CLOSE = "0"
    expect(isCashDailyClose({ cashDailyClose: true })).toBe(false)
    process.env.CASH_DAILY_CLOSE = "false"
    expect(isCashDailyClose({ cashDailyClose: true })).toBe(false)
  })

  it("env 1/true forces ON even if config omitted", () => {
    process.env.CASH_DAILY_CLOSE = "1"
    expect(isCashDailyClose({})).toBe(true)
    process.env.CASH_DAILY_CLOSE = "true"
    expect(isCashDailyClose({ cashDailyClose: false })).toBe(true)
  })
})

describe("closeReconcileBuckets", () => {
  it("POS expected = pos + cash; transfer separate; unassigned excluded", () => {
    const b = closeReconcileBuckets({
      byMethod: { pos: 100, cash: 20, transfer: 50, cheque: 9, credit: 8 },
      recordPaid: 30,
      prepaid: 5,
    })
    expect(b.posExpected).toBe(120)
    expect(b.transferExpected).toBe(50)
    expect(b.unassigned).toBe(35)
    // unassigned must not leak into expected
    expect(b.posExpected).not.toBe(120 + 35)
    expect(b.transferExpected).not.toBe(50 + 35)
  })

  it("zeros when empty", () => {
    expect(
      closeReconcileBuckets({
        byMethod: { pos: 0, cash: 0, transfer: 0 },
        recordPaid: 0,
        prepaid: 0,
      }),
    ).toEqual({ posExpected: 0, transferExpected: 0, unassigned: 0 })
  })
})

describe("closeBucketVariance + reason gate", () => {
  it("signed entered - expected; no amount cap", () => {
    expect(closeBucketVariance(100, 100)).toBe(0)
    expect(closeBucketVariance(100, 130)).toBe(30)
    expect(closeBucketVariance(100, 70)).toBe(-30)
    expect(closeBucketVariance(0, 9_999_999_999)).toBe(9_999_999_999)
  })

  it("needs reason only when any variance nonzero", () => {
    expect(needsCloseVarianceReason(0, 0)).toBe(false)
    expect(needsCloseVarianceReason(1, 0)).toBe(true)
    expect(needsCloseVarianceReason(0, -1)).toBe(true)
  })
})

describe("isTillMethod", () => {
  it("accepts enum methods only", () => {
    expect(isTillMethod("pos")).toBe(true)
    expect(isTillMethod("cash")).toBe(true)
    expect(isTillMethod("transfer")).toBe(true)
    expect(isTillMethod(null)).toBe(false)
    expect(isTillMethod("")).toBe(false)
    expect(isTillMethod("card")).toBe(false)
  })
})

describe("cutover default still OFF (ص4 must not flip)", () => {
  it("isCashLedgerCutover({}) === false", () => {
    expect(isCashLedgerCutover({})).toBe(false)
  })
})
