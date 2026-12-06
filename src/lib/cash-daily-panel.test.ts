import { afterEach, describe, expect, it } from "vitest"
import {
  cashDayReceivedTotal,
  depositHeldForTill,
  isCashDailyPanel,
} from "@/lib/cash-daily-panel"

describe("isCashDailyPanel", () => {
  const prev = process.env.CASH_DAILY_PANEL
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_DAILY_PANEL
    else process.env.CASH_DAILY_PANEL = prev
  })

  it("defaults ON when config omitted and env unset", () => {
    delete process.env.CASH_DAILY_PANEL
    expect(isCashDailyPanel()).toBe(true)
    expect(isCashDailyPanel({})).toBe(true)
    expect(isCashDailyPanel({ cashDailyPanel: true })).toBe(true)
  })

  it("turns OFF from tenant config cashDailyPanel false", () => {
    delete process.env.CASH_DAILY_PANEL
    expect(isCashDailyPanel({ cashDailyPanel: false })).toBe(false)
    expect(isCashDailyPanel({ cashDailyPanel: 0 })).toBe(false)
    expect(isCashDailyPanel({ cashDailyPanel: "false" })).toBe(false)
    expect(isCashDailyPanel({ cashDailyPanel: "0" })).toBe(false)
  })

  it("env 0/false forces OFF even if config true", () => {
    process.env.CASH_DAILY_PANEL = "0"
    expect(isCashDailyPanel({ cashDailyPanel: true })).toBe(false)
    process.env.CASH_DAILY_PANEL = "false"
    expect(isCashDailyPanel({})).toBe(false)
  })

  it("env 1/true forces ON even if config false", () => {
    process.env.CASH_DAILY_PANEL = "1"
    expect(isCashDailyPanel({ cashDailyPanel: false })).toBe(true)
    process.env.CASH_DAILY_PANEL = "true"
    expect(isCashDailyPanel({ cashDailyPanel: false })).toBe(true)
  })
})

describe("depositHeldForTill", () => {
  it("sums held and pending_no_show only", () => {
    expect(
      depositHeldForTill([
        { depositPhase: "held", prepaidAmount: 1_000_000, depositAmount: 1_000_000 },
        { depositPhase: "pending_no_show", prepaidAmount: 500_000, depositAmount: 500_000 },
        { depositPhase: "refunded", prepaidAmount: 0, depositAmount: 2_000_000 },
        { depositPhase: "retained", prepaidAmount: 300_000, depositAmount: 300_000 },
        { depositPhase: "none", prepaidAmount: 100_000 },
      ]),
    ).toBe(1_500_000)
  })

  it("falls back to prepaidAmount when depositAmount omitted", () => {
    expect(
      depositHeldForTill([{ depositPhase: "held", prepaidAmount: 750_000 }]),
    ).toBe(750_000)
  })

  it("uses depositAmount when prepaid mirror is 0 (wallet ON)", () => {
    expect(
      depositHeldForTill([{ depositPhase: "held", prepaidAmount: 0, depositAmount: 3_000_000 }]),
    ).toBe(3_000_000)
  })

  it("returns 0 for empty", () => {
    expect(depositHeldForTill([])).toBe(0)
  })
})

describe("cashDayReceivedTotal — deposit never re-added", () => {
  it("cutover OFF: depositHeld is not added on top of payments (no double-count)", () => {
    const depositHeld = 2_000_000
    const received = cashDayReceivedTotal({
      cutover: false,
      payments: 2_000_000, // payment-rail hold already in payments
      refunds: 0,
      recordPaid: 0,
      prepaid: 0, // hasDepositPayment → prepaidForTill skipped
      pkgReceived: 0,
      ledgerReceived: 0,
      depositHeld,
    })
    expect(received).toBe(2_000_000)
    expect(received).not.toBe(2_000_000 + depositHeld)
  })

  it("cutover ON: uses ledger received only; depositHeld still not added", () => {
    const received = cashDayReceivedTotal({
      cutover: true,
      payments: 9_999_999,
      refunds: 0,
      recordPaid: 9_999_999,
      prepaid: 9_999_999,
      pkgReceived: 9_999_999,
      ledgerReceived: 3_500_000,
      depositHeld: 1_000_000,
    })
    expect(received).toBe(3_500_000)
  })

  it("cutover OFF with bare prepaid (no deposit rail) still adds prepaid once", () => {
    expect(
      cashDayReceivedTotal({
        cutover: false,
        payments: 0,
        refunds: 0,
        recordPaid: 0,
        prepaid: 400_000,
        pkgReceived: 0,
        ledgerReceived: 0,
        depositHeld: 0,
      }),
    ).toBe(400_000)
  })
})
