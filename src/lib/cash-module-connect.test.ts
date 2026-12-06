import { afterEach, describe, expect, it } from "vitest"
import { isCashModuleConnect } from "@/lib/cash-module-connect"

describe("isCashModuleConnect", () => {
  const prev = process.env.CASH_MODULE_CONNECT
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_MODULE_CONNECT
    else process.env.CASH_MODULE_CONNECT = prev
  })

  it("defaults OFF", () => {
    delete process.env.CASH_MODULE_CONNECT
    expect(isCashModuleConnect()).toBe(false)
    expect(isCashModuleConnect({})).toBe(false)
    expect(isCashModuleConnect({ cashModuleConnect: false })).toBe(false)
  })

  it("turns ON from tenant config", () => {
    delete process.env.CASH_MODULE_CONNECT
    expect(isCashModuleConnect({ cashModuleConnect: true })).toBe(true)
    expect(isCashModuleConnect({ cashModuleConnect: 1 })).toBe(true)
    expect(isCashModuleConnect({ cashModuleConnect: "true" })).toBe(true)
    expect(isCashModuleConnect({ cashModuleConnect: "1" })).toBe(true)
  })

  it("env 0/false forces OFF", () => {
    process.env.CASH_MODULE_CONNECT = "0"
    expect(isCashModuleConnect({ cashModuleConnect: true })).toBe(false)
    process.env.CASH_MODULE_CONNECT = "false"
    expect(isCashModuleConnect({ cashModuleConnect: true })).toBe(false)
  })

  it("env 1/true forces ON", () => {
    process.env.CASH_MODULE_CONNECT = "1"
    expect(isCashModuleConnect({})).toBe(true)
    process.env.CASH_MODULE_CONNECT = "true"
    expect(isCashModuleConnect({ cashModuleConnect: false })).toBe(true)
  })
})
