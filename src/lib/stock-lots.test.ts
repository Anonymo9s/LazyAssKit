import { describe, expect, it } from "vitest"

import {
  EXPIRY_WARN_DAYS,
  MATERIALS_CATEGORY,
  expiryLevel,
  formatLotExpiry,
  isExpired,
  isNearExpiry,
  lotLabel,
  nearOrExpiredCount,
  nearestExpiresAtForItem,
} from "./stock-lot-display"
import { lotsEligibleForConsumption } from "./stock-lots"

describe("lotsEligibleForConsumption", () => {
  const now = new Date("2026-06-01T12:00:00.000Z")

  it("keeps lots with no expiry or a future expiry", () => {
    const lots = [
      { id: "a", lotCode: "A", expiresAt: null, qtyRemaining: 2 },
      { id: "b", lotCode: "B", expiresAt: new Date(now.getTime() + 1000), qtyRemaining: 5 },
      { id: "c", lotCode: "C", expiresAt: now, qtyRemaining: 1 },
    ]
    expect(lotsEligibleForConsumption(lots, now).map((l) => l.id)).toEqual(["a", "b", "c"])
  })

  it("excludes expired lots and zero-remaining rows from FEFO consumption", () => {
    const lots = [
      { id: "expired", lotCode: "E", expiresAt: new Date(now.getTime() - 1), qtyRemaining: 99 },
      { id: "empty", lotCode: "Z", expiresAt: new Date(now.getTime() + 86_400_000), qtyRemaining: 0 },
      { id: "ok", lotCode: "OK", expiresAt: new Date(now.getTime() + 86_400_000), qtyRemaining: 3 },
    ]
    expect(lotsEligibleForConsumption(lots, now).map((l) => l.id)).toEqual(["ok"])
  })

  it("does not auto-prefer an expired lot even when it is the soonest FEFO candidate", () => {
    const lots = [
      { id: "expired-soonest", lotCode: "OLD", expiresAt: new Date(now.getTime() - 86_400_000), qtyRemaining: 10 },
      { id: "later", lotCode: "NEW", expiresAt: new Date(now.getTime() + 10 * 86_400_000), qtyRemaining: 10 },
    ]
    // Same order listOpenLots would return (expiresAt asc) — expired must not win
    expect(lotsEligibleForConsumption(lots, now).map((l) => l.id)).toEqual(["later"])
  })
})

describe("isNearExpiry", () => {
  const now = new Date("2026-06-01T12:00:00.000Z")

  it("returns false when expiry is missing", () => {
    expect(isNearExpiry(null, now)).toBe(false)
  })

  it("warns within warn window", () => {
    const soon = new Date(now.getTime() + EXPIRY_WARN_DAYS * 24 * 60 * 60 * 1000)
    expect(isNearExpiry(soon, now)).toBe(true)
  })

  it("does not warn when already expired", () => {
    const past = new Date(now.getTime() - 1000)
    expect(isNearExpiry(past, now)).toBe(false)
  })
})

describe("isExpired", () => {
  const now = new Date("2026-06-01T12:00:00.000Z")

  it("is false when expiry is missing or not yet past", () => {
    expect(isExpired(null, now)).toBe(false)
    expect(isExpired(undefined, now)).toBe(false)
    expect(isExpired(new Date(Number.NaN), now)).toBe(false)
    expect(isExpired(now, now)).toBe(false)
    expect(isExpired(new Date(now.getTime() + 1000), now)).toBe(false)
  })

  it("is true when expiry is already past", () => {
    expect(isExpired(new Date(now.getTime() - 1000), now)).toBe(true)
  })
})

describe("expiryLevel", () => {
  const now = new Date("2026-06-01T12:00:00.000Z")

  it("returns null without a usable date", () => {
    expect(expiryLevel(null, now)).toBeNull()
    expect(expiryLevel("", now)).toBeNull()
    expect(expiryLevel("not-a-date", now)).toBeNull()
  })

  it("classifies expired, near, and ok windows", () => {
    expect(expiryLevel(new Date(now.getTime() - 1000), now)).toBe("expired")
    expect(expiryLevel(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000), now)).toBe("near")
    expect(
      expiryLevel(new Date(now.getTime() + (EXPIRY_WARN_DAYS + 1) * 24 * 60 * 60 * 1000), now),
    ).toBe("ok")
  })

  it("accepts ISO strings from the list API", () => {
    expect(expiryLevel(new Date(now.getTime() + 1000).toISOString(), now)).toBe("near")
  })
})

describe("nearOrExpiredCount", () => {
  const now = new Date("2026-06-01T12:00:00.000Z")

  it("counts only near and expired materials rows", () => {
    expect(
      nearOrExpiredCount(
        [
          { nearestExpiresAt: new Date(now.getTime() - 1000).toISOString() },
          { nearestExpiresAt: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString() },
          {
            nearestExpiresAt: new Date(
              now.getTime() + (EXPIRY_WARN_DAYS + 10) * 24 * 60 * 60 * 1000,
            ).toISOString(),
          },
          { nearestExpiresAt: null },
        ],
        now,
      ),
    ).toBe(2)
  })
})

describe("nearestExpiresAtForItem", () => {
  it("exposes ISO expiry only for materials", () => {
    const when = new Date("2026-07-01T00:00:00.000Z")
    const map = new Map([["item-1", when]])
    expect(nearestExpiresAtForItem(MATERIALS_CATEGORY, "item-1", map)).toBe(when.toISOString())
    expect(nearestExpiresAtForItem("مصرفی", "item-1", map)).toBeNull()
    expect(nearestExpiresAtForItem(MATERIALS_CATEGORY, "missing", map)).toBeNull()
  })
})

describe("lotLabel", () => {
  it("shows the Tehran Jalali day and a Persian quantity", () => {
    // نیمه‌شب ۱۵ آگوست به وقت تهران = ۲۰:۳۰ روز قبل به UTC
    const expiresAt = new Date("2026-08-14T20:30:00.000Z")
    expect(lotLabel({ lotCode: "B12", expiresAt, qtyRemaining: 12.5 })).toBe(
      "B12 · ۱۴۰۵/۰۵/۲۴ · مانده ۱۲.۵",
    )
  })

  it("uses a dash when the lot has no code or expiry", () => {
    expect(lotLabel({ lotCode: "  ", expiresAt: null, qtyRemaining: 3 })).toBe(
      "— · بدون انقضا · مانده ۳",
    )
  })
})

describe("formatLotExpiry", () => {
  it("matches the Tehran day used by lotLabel", () => {
    const expiresAt = new Date("2026-08-14T20:30:00.000Z")
    expect(formatLotExpiry(expiresAt)).toBe("۱۴۰۵/۰۵/۲۴")
  })
})