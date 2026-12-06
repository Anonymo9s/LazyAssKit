import { describe, expect, it } from "vitest"
import {
  canReadWalletBalance,
  canWriteWalletKind,
  walletKindRequiresReason,
} from "@/lib/patient-wallet-auth"
import type { UserRole } from "@/lib/session"

describe("patient-wallet-auth", () => {
  const manager = { role: "management" as UserRole, uid: "u1" }
  const secretary = { role: "secretary" as UserRole, uid: "u2" }
  const provider = { role: "line" as UserRole, uid: "u3" }
  const sales = { role: "sales" as UserRole, uid: "u4" }
  const tokenMgr = { role: "management" as UserRole, uid: null }

  it("manager and secretary can read balance; provider/sales/token cannot", () => {
    expect(canReadWalletBalance(manager)).toBe(true)
    expect(canReadWalletBalance(secretary)).toBe(true)
    expect(canReadWalletBalance(provider)).toBe(false)
    expect(canReadWalletBalance(sales)).toBe(false)
    expect(canReadWalletBalance(tokenMgr)).toBe(false)
  })

  it("secretary may topup/apply but not refund/forfeit/adjust/transfer", () => {
    expect(canWriteWalletKind(secretary, "topup")).toBe(true)
    expect(canWriteWalletKind(secretary, "apply")).toBe(true)
    expect(canWriteWalletKind(secretary, "refund")).toBe(false)
    expect(canWriteWalletKind(secretary, "forfeit")).toBe(false)
    expect(canWriteWalletKind(secretary, "adjust")).toBe(false)
    expect(canWriteWalletKind(secretary, "transfer_out")).toBe(false)
  })

  it("human manager may write manager-only kinds; provider cannot write anything", () => {
    expect(canWriteWalletKind(manager, "refund")).toBe(true)
    expect(canWriteWalletKind(manager, "forfeit")).toBe(true)
    expect(canWriteWalletKind(manager, "adjust")).toBe(true)
    expect(canWriteWalletKind(provider, "topup")).toBe(false)
    expect(canWriteWalletKind(tokenMgr, "refund")).toBe(false)
  })

  it("manager-only kinds require reason", () => {
    expect(walletKindRequiresReason("topup")).toBe(false)
    expect(walletKindRequiresReason("apply")).toBe(false)
    expect(walletKindRequiresReason("refund")).toBe(true)
    expect(walletKindRequiresReason("forfeit")).toBe(true)
    expect(walletKindRequiresReason("adjust")).toBe(true)
    expect(walletKindRequiresReason("transfer_in")).toBe(true)
  })
})
