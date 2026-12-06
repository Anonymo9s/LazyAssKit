import { afterEach, describe, expect, it } from "vitest"
import { isCashExcelLedger } from "./cash-excel-ledger"

describe("isCashExcelLedger", () => {
  const prev = process.env.CASH_EXCEL_LEDGER
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_EXCEL_LEDGER
    else process.env.CASH_EXCEL_LEDGER = prev
  })

  it("defaults off", () => {
    delete process.env.CASH_EXCEL_LEDGER
    expect(isCashExcelLedger()).toBe(false)
    expect(isCashExcelLedger({})).toBe(false)
    expect(isCashExcelLedger({ cashExcelLedger: false })).toBe(false)
  })

  it("turns on from tenant config", () => {
    delete process.env.CASH_EXCEL_LEDGER
    expect(isCashExcelLedger({ cashExcelLedger: true })).toBe(true)
    expect(isCashExcelLedger({ cashExcelLedger: 1 })).toBe(true)
    expect(isCashExcelLedger({ cashExcelLedger: "true" })).toBe(true)
    expect(isCashExcelLedger({ cashExcelLedger: "1" })).toBe(true)
  })

  it("env forces off", () => {
    process.env.CASH_EXCEL_LEDGER = "0"
    expect(isCashExcelLedger({ cashExcelLedger: true })).toBe(false)
    process.env.CASH_EXCEL_LEDGER = "false"
    expect(isCashExcelLedger({ cashExcelLedger: true })).toBe(false)
  })

  it("env forces on", () => {
    process.env.CASH_EXCEL_LEDGER = "1"
    expect(isCashExcelLedger({})).toBe(true)
    process.env.CASH_EXCEL_LEDGER = "true"
    expect(isCashExcelLedger({ cashExcelLedger: false })).toBe(true)
  })
})
