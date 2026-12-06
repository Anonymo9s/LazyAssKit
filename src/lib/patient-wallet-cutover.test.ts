import { beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "@/lib/api-utils"
import {
  assertWalletNotAlreadyEnabled,
  dryRunWalletDepositCutover,
  listEnableBlockingHolds,
  listUnmigratedHeldDeposits,
  mergeWalletEnabledAt,
  migrateHeldDepositToWallet,
  shouldUseWalletDepositCancel,
  walletCutoverHoldKey,
  type UnmigratedHold,
} from "@/lib/patient-wallet-cutover"

const mocks = vi.hoisted(() => ({
  sumEarmarked: vi.fn(async (_tx: unknown, id: string) => (id === "migrated" ? 2_000_000 : 0)),
  writeEntry: vi.fn(async () => ({ created: true, entry: { id: "e1" } })),
}))

vi.mock("@/lib/patient-wallet", async (original) => {
  const mod = await original<typeof import("@/lib/patient-wallet")>()
  return {
    ...mod,
    sumEarmarkedTopupForAppointment: mocks.sumEarmarked,
    writeWalletEntry: mocks.writeEntry,
  }
})

function fakeListTx(rows: Array<Record<string, unknown>>) {
  return {
    select() {
      return {
        from() {
          return Promise.resolve(rows)
        },
      }
    },
  } as never
}

function fakeMigrateTx(custom: Record<string, unknown>): {
  tx: never
  updated: Array<Record<string, unknown>>
} {
  const updated: Array<Record<string, unknown>> = []
  const tx = {
    select() {
      return {
        from() {
          return {
            where() {
              return {
                limit() {
                  return Promise.resolve([{ custom }])
                },
              }
            },
          }
        },
      }
    },
    update() {
      return {
        set(values: Record<string, unknown>) {
          return {
            where() {
              updated.push(values)
              return Promise.resolve()
            },
          }
        },
      }
    },
  }
  return { tx: tx as never, updated }
}

const hold: UnmigratedHold = {
  appointmentId: "open1",
  patientId: "p1",
  startsAt: new Date("2026-12-01T08:00:00.000Z"),
  phase: "held",
  heldAmount: 1_000_000,
  earmarked: 0,
  shortfall: 1_000_000,
  method: "pos",
  prepaidAmount: 1_000_000,
}

describe("patient-wallet-cutover", () => {
  beforeEach(() => {
    mocks.sumEarmarked.mockClear()
    mocks.writeEntry.mockReset().mockResolvedValue({ created: true, entry: { id: "e1" } })
  })

  it("lists only open holds with shortfall", async () => {
    const tx = fakeListTx([
      {
        id: "open1",
        patientId: "p1",
        startsAt: new Date("2026-12-01T08:00:00.000Z"),
        prepaidAmount: 1_000_000,
        custom: { deposit: { phase: "held", amount: 1_000_000, method: "pos" } },
      },
      {
        id: "migrated",
        patientId: "p2",
        startsAt: new Date("2026-12-01T09:00:00.000Z"),
        prepaidAmount: 0,
        custom: { deposit: { phase: "held", amount: 2_000_000, method: "cash" } },
      },
      {
        id: "done",
        patientId: "p3",
        startsAt: new Date("2026-12-01T10:00:00.000Z"),
        prepaidAmount: 0,
        custom: { deposit: { phase: "refunded", amount: 500_000, method: "pos" } },
      },
    ])
    const list = await listUnmigratedHeldDeposits(tx)
    expect(list.map((h) => h.appointmentId)).toEqual(["open1"])
    expect(list[0]!.shortfall).toBe(1_000_000)
  })

  it("dry-run totals shortfall without writes", async () => {
    const tx = fakeListTx([
      {
        id: "a",
        patientId: "p",
        startsAt: new Date(),
        prepaidAmount: 0,
        custom: { deposit: { phase: "pending_no_show", amount: 3_000_000, method: "pos" } },
      },
    ])
    const report = await dryRunWalletDepositCutover(tx)
    expect(report.unmigratedCount).toBe(1)
    expect(report.shortfallTotal).toBe(3_000_000)
    expect(report.blockingCount).toBe(1)
    expect(report.blocking[0]).toMatchObject({
      appointmentId: "a",
      reason: "shortfall",
      shortfall: 3_000_000,
    })
    expect(mocks.writeEntry).not.toHaveBeenCalled()
  })

  it("dry-run lists prepaid_dirty as blocked even when shortfall is 0", async () => {
    mocks.sumEarmarked.mockResolvedValue(2_000_000)
    const tx = fakeListTx([
      {
        id: "dirty",
        patientId: "p",
        startsAt: new Date(),
        prepaidAmount: 2_000_000,
        custom: {
          deposit: {
            phase: "held",
            amount: 2_000_000,
            method: "pos",
            walletMigratedAt: "2020-01-01T00:00:00.000Z",
          },
        },
      },
    ])
    const report = await dryRunWalletDepositCutover(tx)
    expect(report.unmigratedCount).toBe(0)
    expect(report.blockingCount).toBe(1)
    expect(report.blocking[0]).toMatchObject({
      appointmentId: "dirty",
      reason: "prepaid_dirty",
      prepaidAmount: 2_000_000,
      shortfall: 0,
    })
  })

  it("mergeWalletEnabledAt refuses future timestamp", async () => {
    const tx = fakeListTx([])
    await expect(
      mergeWalletEnabledAt(tx, {}, "2099-01-01T00:00:00.000Z"),
    ).rejects.toBeInstanceOf(HttpError)
  })

  it("refuses second enable when wallet already on", () => {
    expect(() =>
      assertWalletNotAlreadyEnabled({ walletEnabledAt: "2020-01-01T00:00:00.000Z" }),
    ).toThrow(HttpError)
    try {
      assertWalletNotAlreadyEnabled({ walletEnabledAt: "2020-01-01T00:00:00.000Z" })
    } catch (e) {
      expect(e).toMatchObject({ code: "wallet_already_enabled" })
    }
  })

  it("shouldUseWalletDepositCancel prefers wallet when migrated under flag OFF", () => {
    expect(
      shouldUseWalletDepositCancel({
        walletEnabled: false,
        custom: { deposit: { walletMigratedAt: "2020-01-01T00:00:00.000Z" } },
        earmarked: 0,
      }),
    ).toBe(true)
    expect(
      shouldUseWalletDepositCancel({
        walletEnabled: false,
        custom: { deposit: { phase: "held", amount: 1 } },
        earmarked: 2_000_000,
      }),
    ).toBe(true)
    expect(
      shouldUseWalletDepositCancel({
        walletEnabled: false,
        custom: { deposit: { phase: "held", amount: 1 } },
        earmarked: 0,
      }),
    ).toBe(false)
  })

  it("migrate writes topup with skipCashLedger and zeros prepaid", async () => {
    const { tx, updated } = fakeMigrateTx({
      deposit: { phase: "held", amount: 1_000_000, method: "pos", paymentId: "pay1" },
    })
    const r = await migrateHeldDepositToWallet(tx, {
      tenantId: "t1",
      hold,
      session: { role: "management", uid: "u1" },
    })
    expect(r.created).toBe(true)
    expect(r.prepaidAmount).toBe(0)
    expect(mocks.writeEntry).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        kind: "topup",
        amount: 1_000_000,
        appointmentId: "open1",
        skipCashLedger: true,
        walletEnabled: true,
        idempotencyKey: walletCutoverHoldKey("t1", "open1"),
      }),
    )
    expect(updated[0]).toMatchObject({ prepaidAmount: 0 })
    expect(
      (updated[0]!.custom as { deposit: { walletMigratedAt?: string } }).deposit.walletMigratedAt,
    ).toBeTruthy()
  })

  it("migrate second run is idempotent (created false)", async () => {
    mocks.writeEntry.mockResolvedValue({ created: false, entry: { id: "e1" } })
    const { tx } = fakeMigrateTx({
      deposit: { phase: "held", amount: 1_000_000, method: "pos" },
    })
    const r = await migrateHeldDepositToWallet(tx, {
      tenantId: "t1",
      hold,
      session: { role: "management", uid: "u1" },
    })
    expect(r.created).toBe(false)
    expect(r.prepaidAmount).toBe(0)
    expect(mocks.writeEntry).toHaveBeenCalledTimes(1)
  })

  it("mergeWalletEnabledAt refuses when unmigrated remain", async () => {
    const tx = fakeListTx([
      {
        id: "open1",
        patientId: "p1",
        startsAt: new Date(),
        prepaidAmount: 1,
        custom: { deposit: { phase: "held", amount: 1, method: "cash" } },
      },
    ])
    await expect(mergeWalletEnabledAt(tx, {}, "2020-01-01T00:00:00.000Z")).rejects.toBeInstanceOf(
      HttpError,
    )
    await expect(mergeWalletEnabledAt(tx, {}, "2020-01-01T00:00:00.000Z")).rejects.toMatchObject({
      code: "wallet_cutover_incomplete",
    })
  })

  it("enable blocks when earmarks cover but prepaid mirror was restored", async () => {
    mocks.sumEarmarked.mockImplementation(async (_tx: unknown, id: string) =>
      id === "dirty" ? 2_000_000 : 0,
    )
    const tx = fakeListTx([
      {
        id: "dirty",
        patientId: "p1",
        startsAt: new Date(),
        prepaidAmount: 2_000_000,
        custom: { deposit: { phase: "held", amount: 2_000_000, method: "pos" } },
      },
    ])
    const blocking = await listEnableBlockingHolds(tx)
    expect(blocking).toHaveLength(1)
    expect(blocking[0]!.shortfall).toBe(0)
    expect(blocking[0]!.prepaidAmount).toBe(2_000_000)
    await expect(mergeWalletEnabledAt(tx, {}, "2020-01-01T00:00:00.000Z")).rejects.toMatchObject({
      code: "wallet_cutover_incomplete",
    })
  })

  it("mergeWalletEnabledAt succeeds when clean", async () => {
    const tx = fakeListTx([])
    const next = await mergeWalletEnabledAt(tx, { other: 1 }, "2020-01-01T00:00:00.000Z")
    expect(next.walletEnabledAt).toBe("2020-01-01T00:00:00.000Z")
    expect(next.other).toBe(1)
  })

  it("cutover hold key is stable uuid", () => {
    const a = walletCutoverHoldKey("t", "appt")
    const b = walletCutoverHoldKey("t", "appt")
    expect(a).toBe(b)
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    )
  })
})
