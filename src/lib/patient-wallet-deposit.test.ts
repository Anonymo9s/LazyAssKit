import { beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/lib/api-utils"
import { readDepositCustom } from "@/lib/cash-deposit"
import type { SessionPayload } from "@/lib/session"
import type { UserRole } from "@/lib/session"

const mocks = vi.hoisted(() => ({
  sumEarmarked: vi.fn(async () => 0),
  writeEntry: vi.fn(async () => ({ created: true, entry: { id: "e1" } })),
  clearEarmarks: vi.fn(async () => 1),
  logAudit: vi.fn(async () => undefined),
}))

vi.mock("@/lib/patient-wallet", () => ({
  sumEarmarkedTopupForAppointment: mocks.sumEarmarked,
  writeWalletEntry: mocks.writeEntry,
  clearWalletEarmarksOnCancel: mocks.clearEarmarks,
}))

vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }))

import {
  applyWalletDepositDecision,
  ensureWalletDepositHold,
  markWalletDepositPendingNoShow,
  walletDepositOnCancel,
  walletHoldBaseline,
} from "@/lib/patient-wallet-deposit"

const tx = {} as never
const secretary = {
  tid: "t1",
  uid: "u-sec",
  role: "secretary" as UserRole,
} as SessionPayload
const manager = {
  tid: "t1",
  uid: "u-mgr",
  role: "management" as UserRole,
} as SessionPayload

describe("walletHoldBaseline", () => {
  it("uses max(earmark, open custom) so partial earmark cannot understate hold", () => {
    expect(walletHoldBaseline(5, { phase: "held", amount: 3 })).toBe(5)
    expect(walletHoldBaseline(2, { phase: "held", amount: 5 })).toBe(5)
    expect(walletHoldBaseline(0, { phase: "held", amount: 3 })).toBe(3)
    expect(walletHoldBaseline(0, { phase: "none", amount: 3 })).toBe(0)
  })
})

describe("ensureWalletDepositHold", () => {
  beforeEach(() => {
    mocks.sumEarmarked.mockReset().mockResolvedValue(0)
    mocks.writeEntry.mockReset().mockResolvedValue({ created: true, entry: { id: "e1" } })
    mocks.clearEarmarks.mockReset().mockResolvedValue(1)
  })

  it("tops up when baseline is 0 and returns prepaidAmount 0", async () => {
    const r = await ensureWalletDepositHold(tx, {
      session: secretary,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      amount: 2_000_000,
      method: "pos",
      custom: null,
      status: "booked",
      walletEnabled: true,
    })
    expect(r.prepaidAmount).toBe(0)
    expect(r.created).toBe(true)
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: "topup", amount: 2_000_000 }),
    )
    expect(readDepositCustom(r.custom).phase).toBe("held")
    expect(readDepositCustom(r.custom).amount).toBe(2_000_000)
  })

  it("does not topup when open custom amount already matches (earmarks cleared)", async () => {
    const r = await ensureWalletDepositHold(tx, {
      session: secretary,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      amount: 2_000_000,
      method: "pos",
      custom: { deposit: { phase: "held", amount: 2_000_000, method: "pos" } },
      status: "booked",
      walletEnabled: true,
    })
    expect(mocks.writeEntry).not.toHaveBeenCalled()
    expect(r.prepaidAmount).toBe(0)
    expect(r.created).toBe(false)
  })

  it("does not double-topup when earmark is only a partial raise after clear", async () => {
    mocks.sumEarmarked.mockResolvedValue(2_000_000)
    const r = await ensureWalletDepositHold(tx, {
      session: secretary,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      amount: 5_000_000,
      method: "pos",
      custom: { deposit: { phase: "held", amount: 5_000_000, method: "pos" } },
      status: "booked",
      walletEnabled: true,
    })
    expect(mocks.writeEntry).not.toHaveBeenCalled()
    expect(r.created).toBe(false)
  })

  it("secretary cannot lower hold", async () => {
    mocks.sumEarmarked.mockResolvedValue(5_000_000)
    await expect(
      ensureWalletDepositHold(tx, {
        session: secretary,
        patientId: "p1",
        appointmentId: "a1",
        appointmentStartsAt: "2026-12-02T10:00:00.000Z",
        amount: 3_000_000,
        method: "pos",
        custom: { deposit: { phase: "held", amount: 5_000_000, method: "pos" } },
        status: "booked",
        walletEnabled: true,
        actorIsManager: false,
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(mocks.writeEntry).not.toHaveBeenCalled()
  })

  it("secretary lower without depositMethod is still 409 not 400", async () => {
    mocks.sumEarmarked.mockResolvedValue(5_000_000)
    await expect(
      ensureWalletDepositHold(tx, {
        session: secretary,
        patientId: "p1",
        appointmentId: "a1",
        appointmentStartsAt: "2026-12-02T10:00:00.000Z",
        amount: 3_000_000,
        method: "",
        custom: { deposit: { phase: "held", amount: 5_000_000, method: "pos" } },
        status: "booked",
        walletEnabled: true,
        actorIsManager: false,
      }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it("manager lowers hold via refund of surplus", async () => {
    mocks.sumEarmarked.mockResolvedValue(5_000_000)
    const r = await ensureWalletDepositHold(tx, {
      session: manager,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      amount: 3_000_000,
      method: "pos",
      custom: { deposit: { phase: "held", amount: 5_000_000, method: "pos" } },
      status: "booked",
      walletEnabled: true,
      actorIsManager: true,
    })
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: "refund", amount: 2_000_000 }),
    )
    expect(mocks.clearEarmarks).toHaveBeenCalled()
    expect(readDepositCustom(r.custom).amount).toBe(3_000_000)
    expect(r.prepaidAmount).toBe(0)
  })
})

describe("walletDepositOnCancel", () => {
  beforeEach(() => {
    mocks.clearEarmarks.mockReset().mockResolvedValue(1)
  })

  it("clears earmarks and deposit custom; prepaid 0", async () => {
    const r = await walletDepositOnCancel(tx, {
      appointmentId: "a1",
      custom: { deposit: { phase: "held", amount: 1_000_000, method: "cash" } },
      walletEnabled: true,
    })
    expect(mocks.clearEarmarks).toHaveBeenCalledWith(tx, {
      appointmentId: "a1",
      walletEnabled: true,
    })
    expect(readDepositCustom(r.custom).phase).toBe("none")
    expect(r.prepaidAmount).toBe(0)
  })
})

describe("applyWalletDepositDecision", () => {
  beforeEach(() => {
    mocks.sumEarmarked.mockReset().mockResolvedValue(2_000_000)
    mocks.writeEntry.mockReset().mockResolvedValue({ created: true, entry: { id: "e1" } })
    mocks.clearEarmarks.mockReset().mockResolvedValue(1)
    mocks.logAudit.mockReset()
  })

  it("retain forfeits held amount", async () => {
    const r = await applyWalletDepositDecision(tx, {
      session: manager,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      custom: { deposit: { phase: "pending_no_show", amount: 2_000_000, method: "pos" } },
      outcome: "retain",
      reason: "غیبت",
      walletEnabled: true,
    })
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: "forfeit", amount: 2_000_000 }),
    )
    expect(readDepositCustom(r.custom).phase).toBe("retained")
    expect(r.prepaidAmount).toBe(0)
  })

  it("partial refund keeps remainder held via custom amount", async () => {
    const r = await applyWalletDepositDecision(tx, {
      session: manager,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      custom: { deposit: { phase: "pending_no_show", amount: 2_000_000, method: "pos" } },
      outcome: "partial_refund",
      amount: 500_000,
      reason: "بخشی عودت",
      walletEnabled: true,
    })
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: "refund", amount: 500_000 }),
    )
    expect(mocks.clearEarmarks).toHaveBeenCalled()
    const d = readDepositCustom(r.custom)
    expect(d.phase).toBe("held")
    expect(d.amount).toBe(1_500_000)
  })

  it("retain uses max(earmark, custom) so partial earmark cannot under-forfeit", async () => {
    mocks.sumEarmarked.mockResolvedValue(500_000)
    await applyWalletDepositDecision(tx, {
      session: manager,
      patientId: "p1",
      appointmentId: "a1",
      appointmentStartsAt: "2026-12-02T10:00:00.000Z",
      custom: { deposit: { phase: "pending_no_show", amount: 2_000_000, method: "pos" } },
      outcome: "retain",
      reason: "غیبت",
      walletEnabled: true,
    })
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: "forfeit", amount: 2_000_000 }),
    )
  })

  it("forfeit short balance surfaces writeWalletEntry wallet_insufficient", async () => {
    mocks.writeEntry.mockRejectedValue(
      new HttpError(409, "موجودی کیف پول کافی نیست", "wallet_insufficient"),
    )
    await expect(
      applyWalletDepositDecision(tx, {
        session: manager,
        patientId: "p1",
        appointmentId: "a1",
        appointmentStartsAt: "2026-12-02T10:00:00.000Z",
        custom: { deposit: { phase: "pending_no_show", amount: 2_000_000, method: "pos" } },
        outcome: "retain",
        reason: "غیبت",
        walletEnabled: true,
      }),
    ).rejects.toMatchObject({ code: "wallet_insufficient" })
  })

  it("second decision after partial_refund is refused (no double refund)", async () => {
    await expect(
      applyWalletDepositDecision(tx, {
        session: manager,
        patientId: "p1",
        appointmentId: "a1",
        appointmentStartsAt: "2026-12-02T10:00:00.000Z",
        custom: {
          deposit: {
            phase: "held",
            amount: 1_500_000,
            method: "pos",
            decision: {
              outcome: "partial_refund",
              amount: 500_000,
              reason: "بخشی",
              by: "m1",
              at: "2026-12-02T00:00:00.000Z",
            },
          },
        },
        outcome: "refund",
        reason: "عودت کامل دوباره",
        walletEnabled: true,
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(mocks.writeEntry).not.toHaveBeenCalled()
  })
})

describe("markWalletDepositPendingNoShow", () => {
  it("marks pending_no_show in custom without clearing amount", () => {
    const custom = markWalletDepositPendingNoShow(
      { deposit: { phase: "held", amount: 2_000_000, method: "pos" } },
      2_000_000,
    )
    const d = readDepositCustom(custom)
    expect(d.phase).toBe("pending_no_show")
    expect(d.amount).toBe(2_000_000)
    expect(d.method).toBe("pos")
  })
})
