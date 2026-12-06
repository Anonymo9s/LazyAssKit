import { afterEach, describe, expect, it } from "vitest"
import {
  appointmentBusinessDay,
  backfillKeyFor,
  isCashLedgerCutover,
  PREPAID_IMPUTED_METHOD,
} from "./cash-ledger"

describe("isCashLedgerCutover", () => {
  const prev = process.env.CASH_LEDGER_CUTOVER
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_LEDGER_CUTOVER
    else process.env.CASH_LEDGER_CUTOVER = prev
  })

  it("defaults off without config or env", () => {
    delete process.env.CASH_LEDGER_CUTOVER
    expect(isCashLedgerCutover()).toBe(false)
    expect(isCashLedgerCutover({})).toBe(false)
  })

  it("turns on from tenant config cashLedgerCutoverAt", () => {
    delete process.env.CASH_LEDGER_CUTOVER
    expect(isCashLedgerCutover({ cashLedgerCutoverAt: "2026-11-27" })).toBe(true)
    expect(isCashLedgerCutover({ cashLedgerCutoverAt: true })).toBe(true)
  })

  it("turns on from CASH_LEDGER_CUTOVER env", () => {
    process.env.CASH_LEDGER_CUTOVER = "1"
    expect(isCashLedgerCutover({})).toBe(true)
  })
})

describe("appointmentBusinessDay", () => {
  it("uses Tehran calendar date of startsAt", () => {
    // 2026-11-01 10:00 Tehran = 06:30 UTC
    expect(appointmentBusinessDay(new Date("2026-11-01T06:30:00.000Z"))).toBe("2026-11-01")
  })
})

describe("backfillKeyFor", () => {
  it("is stable per source", () => {
    expect(backfillKeyFor("payments", "abc")).toBe("payments:abc")
    expect(backfillKeyFor("prepaid", "appt")).toBe("prepaid:appt")
    expect(backfillKeyFor("service_record", "sr")).toBe("service_record_paid:sr")
    expect(PREPAID_IMPUTED_METHOD).toBe("cash")
  })
})
