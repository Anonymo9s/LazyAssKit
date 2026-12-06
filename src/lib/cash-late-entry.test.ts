import { afterEach, describe, expect, it } from "vitest"
import { isCashLateEntry } from "@/lib/cash-late-entry"

describe("isCashLateEntry", () => {
  const prev = process.env.CASH_LATE_ENTRY
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_LATE_ENTRY
    else process.env.CASH_LATE_ENTRY = prev
  })

  it("defaults OFF", () => {
    delete process.env.CASH_LATE_ENTRY
    expect(isCashLateEntry()).toBe(false)
    expect(isCashLateEntry({})).toBe(false)
    expect(isCashLateEntry({ cashLateEntry: false })).toBe(false)
  })

  it("tenant config ON", () => {
    delete process.env.CASH_LATE_ENTRY
    expect(isCashLateEntry({ cashLateEntry: true })).toBe(true)
    expect(isCashLateEntry({ cashLateEntry: 1 })).toBe(true)
    expect(isCashLateEntry({ cashLateEntry: "true" })).toBe(true)
    expect(isCashLateEntry({ cashLateEntry: "1" })).toBe(true)
  })

  it("env forces OFF", () => {
    process.env.CASH_LATE_ENTRY = "0"
    expect(isCashLateEntry({ cashLateEntry: true })).toBe(false)
    process.env.CASH_LATE_ENTRY = "false"
    expect(isCashLateEntry({ cashLateEntry: true })).toBe(false)
  })

  it("env forces ON", () => {
    process.env.CASH_LATE_ENTRY = "1"
    expect(isCashLateEntry({})).toBe(true)
    process.env.CASH_LATE_ENTRY = "true"
    expect(isCashLateEntry({ cashLateEntry: false })).toBe(true)
  })
})
