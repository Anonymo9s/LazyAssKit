import { describe, expect, it } from "vitest"
import { tillMethodFromRecord } from "@/lib/cash-ledger-write"
import { isCashModuleConnect } from "@/lib/cash-module-connect"
import { isCashLedgerCutover } from "@/lib/cash-ledger"

describe("tillMethodFromRecord", () => {
  it("keeps till enum methods", () => {
    expect(tillMethodFromRecord("pos")).toBe("pos")
    expect(tillMethodFromRecord("transfer")).toBe("transfer")
    expect(tillMethodFromRecord("cheque")).toBe("cheque")
    expect(tillMethodFromRecord("credit")).toBe("credit")
    expect(tillMethodFromRecord("cash")).toBe("cash")
  })

  it("falls back to cash for free-text / null", () => {
    expect(tillMethodFromRecord(null)).toBe("cash")
    expect(tillMethodFromRecord(undefined)).toBe("cash")
    expect(tillMethodFromRecord("کارت")).toBe("cash")
    expect(tillMethodFromRecord("POS")).toBe("cash")
  })
})

describe("ص6 defaults", () => {
  it("module connect and cutover default OFF", () => {
    delete process.env.CASH_MODULE_CONNECT
    delete process.env.CASH_LEDGER_CUTOVER
    expect(isCashModuleConnect({})).toBe(false)
    expect(isCashLedgerCutover({})).toBe(false)
  })
})
