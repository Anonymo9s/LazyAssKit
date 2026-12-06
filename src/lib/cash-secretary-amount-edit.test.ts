import { afterEach, describe, expect, it } from "vitest"
import { isCashSecretaryAmountEdit } from "@/lib/cash-secretary-amount-edit"

describe("isCashSecretaryAmountEdit", () => {
  const prev = process.env.CASH_SECRETARY_AMOUNT_EDIT
  afterEach(() => {
    if (prev === undefined) delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    else process.env.CASH_SECRETARY_AMOUNT_EDIT = prev
  })

  it("defaults OFF", () => {
    delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    expect(isCashSecretaryAmountEdit()).toBe(false)
    expect(isCashSecretaryAmountEdit({})).toBe(false)
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: false })).toBe(false)
  })

  it("tenant config ON", () => {
    delete process.env.CASH_SECRETARY_AMOUNT_EDIT
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: true })).toBe(true)
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: 1 })).toBe(true)
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: "true" })).toBe(true)
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: "1" })).toBe(true)
  })

  it("env forces OFF", () => {
    process.env.CASH_SECRETARY_AMOUNT_EDIT = "0"
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: true })).toBe(false)
    process.env.CASH_SECRETARY_AMOUNT_EDIT = "false"
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: true })).toBe(false)
  })

  it("env forces ON", () => {
    process.env.CASH_SECRETARY_AMOUNT_EDIT = "1"
    expect(isCashSecretaryAmountEdit({})).toBe(true)
    process.env.CASH_SECRETARY_AMOUNT_EDIT = "true"
    expect(isCashSecretaryAmountEdit({ cashSecretaryAmountEdit: false })).toBe(true)
  })
})
