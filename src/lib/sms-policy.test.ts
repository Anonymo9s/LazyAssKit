import { describe, expect, it } from "vitest"

import {
  DEFAULT_SMS_BRAND,
  evaluateSmsPolicy,
  smsBrandName,
  smsCategoryForKind,
} from "./sms-policy"

/** Build a UTC Date whose Asia/Tehran wall clock is the given HH:mm on a fixed day. */
function tehranAt(hhmm: string): Date {
  return new Date(`2026-06-15T${hhmm}:00+03:30`)
}

describe("evaluateSmsPolicy quiet hours", () => {
  it("operational: allows 08:00 and 20:59; refuses 21:00 and midnight", () => {
    expect(evaluateSmsPolicy({ now: tehranAt("08:00"), category: "operational", text: "x" }).ok).toBe(
      true,
    )
    expect(evaluateSmsPolicy({ now: tehranAt("20:59"), category: "operational", text: "x" }).ok).toBe(
      true,
    )
    const at21 = evaluateSmsPolicy({
      now: tehranAt("21:00"),
      category: "operational",
      text: "x",
    })
    expect(at21.ok).toBe(false)
    if (!at21.ok) {
      expect(at21.code).toBe("quiet_hours")
      expect(at21.reason).toContain("۸ تا ۲۱")
      expect(at21.reason).toContain("صف")
    }
    const midnight = evaluateSmsPolicy({
      now: tehranAt("00:00"),
      category: "operational",
      text: "x",
    })
    expect(midnight.ok).toBe(false)
  })

  it("marketing: allows 09:00 and 19:59; refuses 08:30 and 20:00", () => {
    expect(evaluateSmsPolicy({ now: tehranAt("09:00"), category: "marketing", text: "x" }).ok).toBe(
      true,
    )
    expect(evaluateSmsPolicy({ now: tehranAt("19:59"), category: "marketing", text: "x" }).ok).toBe(
      true,
    )
    expect(evaluateSmsPolicy({ now: tehranAt("08:30"), category: "marketing", text: "x" }).ok).toBe(
      false,
    )
    const at20 = evaluateSmsPolicy({
      now: tehranAt("20:00"),
      category: "marketing",
      text: "x",
    })
    expect(at20.ok).toBe(false)
    if (!at20.ok) expect(at20.reason).toContain("۹ تا ۲۰")
  })

  it("Tehran offset is DST-free (+03:30) around former DST edges", () => {
    // 2026-03-21 / 2026-09-22 would have been DST edges historically; still +03:30.
    const spring = new Date("2026-03-21T08:00:00+03:30")
    const fall = new Date("2026-09-22T08:00:00+03:30")
    expect(evaluateSmsPolicy({ now: spring, category: "operational", text: "x" }).ok).toBe(true)
    expect(evaluateSmsPolicy({ now: fall, category: "operational", text: "x" }).ok).toBe(true)
  })
})

describe("evaluateSmsPolicy no automatic footer", () => {
  it("returns body unchanged on service line (does not contain لغو۱۱)", () => {
    const once = evaluateSmsPolicy({
      now: tehranAt("10:00"),
      category: "operational",
      text: "سلام بیمار",
    })
    expect(once.ok).toBe(true)
    if (once.ok) {
      expect(once.text).toBe("سلام بیمار")
      expect(once.text).not.toContain("لغو۱۱")
      expect(once.text).not.toContain("لغو 11")
    }
  })

  it("leaves secretary-typed لغو ۱۱ untouched (not stripped, not normalized, not duplicated)", () => {
    const typed = "سلام\nلغو ۱۱"
    const again = evaluateSmsPolicy({
      now: tehranAt("10:00"),
      category: "operational",
      text: typed,
    })
    expect(again.ok).toBe(true)
    if (again.ok) expect(again.text).toBe(typed)
  })

  it("does not append footer on marketing line", () => {
    const result = evaluateSmsPolicy({
      now: tehranAt("10:00"),
      category: "marketing",
      text: "کمپین",
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.text).toBe("کمپین")
  })
})

describe("smsBrandName / category", () => {
  it("falls back to Vishnu brand, never کلینیک", () => {
    expect(smsBrandName(null)).toBe(DEFAULT_SMS_BRAND)
    expect(smsBrandName("")).toBe(DEFAULT_SMS_BRAND)
    expect(smsBrandName("  ")).toBe(DEFAULT_SMS_BRAND)
    expect(smsBrandName("ساختمان ویشنو")).toBe("ساختمان ویشنو")
    expect(DEFAULT_SMS_BRAND).not.toBe("کلینیک")
  })

  it("maps kinds to categories", () => {
    expect(smsCategoryForKind("campaign")).toBe("marketing")
    expect(smsCategoryForKind("survey")).toBe("marketing")
    expect(smsCategoryForKind("waitlist_offer")).toBe("marketing")
    expect(smsCategoryForKind("appointment_reminder")).toBe("operational")
    expect(smsCategoryForKind("recall")).toBe("operational")
  })
})
