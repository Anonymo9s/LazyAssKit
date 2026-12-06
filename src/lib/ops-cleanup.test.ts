import { describe, expect, it } from "vitest"
import { tehranMidnight } from "./date"
import {
  assertStaleTransition,
  contractsNeedingEnd,
  isOpenRecallState,
  isRecallDueForExpire,
  canExpireRecall,
  mapStaleAppointmentStatus,
  pickLaserProvider,
  RECALL_EXPIRE_BEFORE_ISO,
  READONLY_COUNT_SQL,
  STALE_APPOINTMENT_BEFORE_ISO,
  STALE_OPEN_STATUSES,
} from "./ops-cleanup"

describe("ops-cleanup cutoffs", () => {
  it("pins 6 Mehr 1405 and 1 Azar 1405 to known Gregorian Tehran midnights", () => {
    expect(STALE_APPOINTMENT_BEFORE_ISO).toBe("2026-09-28")
    expect(RECALL_EXPIRE_BEFORE_ISO).toBe("2026-11-22")
    expect(tehranMidnight(STALE_APPOINTMENT_BEFORE_ISO).toISOString()).toBe(
      "2026-09-27T20:30:00.000Z",
    )
    expect(tehranMidnight(RECALL_EXPIRE_BEFORE_ISO).toISOString()).toBe(
      "2026-11-21T20:30:00.000Z",
    )
  })
})

describe("mapStaleAppointmentStatus", () => {
  it("maps every stale open status → expired (never no_show/canceled)", () => {
    for (const from of STALE_OPEN_STATUSES) {
      expect(mapStaleAppointmentStatus(from)).toBe("expired")
    }
  })

  it("every stale open → expired is a legal transition", () => {
    for (const from of STALE_OPEN_STATUSES) {
      const to = mapStaleAppointmentStatus(from)
      expect(to).toBe("expired")
      expect(assertStaleTransition(from, to)).toBe(true)
    }
  })

  it("leaves terminal statuses unchanged", () => {
    expect(mapStaleAppointmentStatus("done")).toBe("done")
    expect(mapStaleAppointmentStatus("no_show")).toBe("no_show")
    expect(mapStaleAppointmentStatus("canceled")).toBe("canceled")
    expect(mapStaleAppointmentStatus("expired")).toBe("expired")
  })
})

describe("recall expire selection", () => {
  const cutoff = tehranMidnight(RECALL_EXPIRE_BEFORE_ISO)

  it("expires open/snoozed due strictly before 1 Azar", () => {
    expect(isOpenRecallState("open")).toBe(true)
    expect(isOpenRecallState("snoozed")).toBe(true)
    expect(canExpireRecall("open")).toBe(true)
    expect(canExpireRecall("snoozed")).toBe(true)
    expect(canExpireRecall("dismissed")).toBe(false)
    expect(canExpireRecall("booked")).toBe(false)

    // 30 Aban 1405 noon Tehran = still before 1 Azar midnight
    expect(isRecallDueForExpire(new Date("2026-11-21T12:00:00+03:30"), cutoff)).toBe(true)
    // exactly 1 Azar midnight — not expired (queue starts that day)
    expect(isRecallDueForExpire(cutoff, cutoff)).toBe(false)
    expect(isRecallDueForExpire(new Date("2026-11-22T00:00:01+03:30"), cutoff)).toBe(false)
  })
})

describe("pickLaserProvider", () => {
  it("prefers exact واحد لیزر on line L", () => {
    const pick = pickLaserProvider([
      { id: "a", name: "لیزر ویشنو", lineCode: "L", type: "تکنسین", code: null },
      { id: "b", name: "واحد لیزر", lineCode: "L", type: "تکنسین", code: null },
      { id: "c", name: "واحد لیزر", lineCode: "F", type: "تکنسین", code: null },
    ])
    expect(pick?.id).toBe("b")
  })

  it("falls back to single لیزر name on L", () => {
    const pick = pickLaserProvider([
      { id: "a", name: "اپراتور لیزر", lineCode: "L", type: "تکنسین", code: null },
    ])
    expect(pick?.id).toBe("a")
  })

  it("refuses ambiguous L matches", () => {
    expect(
      pickLaserProvider([
        { id: "a", name: "لیزر ۱", lineCode: "L", type: "تکنسین", code: null },
        { id: "b", name: "لیزر ۲", lineCode: "L", type: "تکنسین", code: null },
      ]),
    ).toBeNull()
  })

  it("ignores non-L lines", () => {
    expect(
      pickLaserProvider([{ id: "a", name: "واحد لیزر", lineCode: "B", type: "تکنسین", code: null }]),
    ).toBeNull()
  })
})

describe("contractsNeedingEnd", () => {
  const asOf = tehranMidnight("2026-11-22")

  it("includes null effective_to and future ends; skips already ended", () => {
    const rows = [
      {
        id: "open",
        providerId: "p",
        effectiveFrom: new Date("2025-01-01T00:00:00Z"),
        effectiveTo: null,
      },
      {
        id: "future",
        providerId: "p",
        effectiveFrom: new Date("2025-01-01T00:00:00Z"),
        effectiveTo: new Date("2027-01-01T00:00:00Z"),
      },
      {
        id: "past",
        providerId: "p",
        effectiveFrom: new Date("2024-01-01T00:00:00Z"),
        effectiveTo: new Date("2026-01-01T00:00:00Z"),
      },
    ]
    expect(contractsNeedingEnd(rows, asOf).map((c) => c.id)).toEqual(["open", "future"])
  })

  it("second pass is empty (idempotent)", () => {
    const ended = [
      {
        id: "done",
        providerId: "p",
        effectiveFrom: new Date("2025-01-01T00:00:00Z"),
        effectiveTo: asOf,
      },
    ]
    expect(contractsNeedingEnd(ended, asOf)).toEqual([])
  })
})

describe("READONLY_COUNT_SQL", () => {
  it("ships all three item query bundles without PII columns", () => {
    const blob = Object.values(READONLY_COUNT_SQL).join("\n")
    expect(blob).toContain("2026-09-28")
    expect(blob).toContain("2026-11-22")
    expect(blob.toLowerCase()).not.toMatch(/\bphone\b/)
    expect(blob.toLowerCase()).not.toMatch(/\bname\b.*patients/)
  })
})
