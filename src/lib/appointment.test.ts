import { describe, expect, it } from "vitest"
import {
  canTransitionAppointment,
  dayWindow,
  isLostRateStatus,
  isTerminalAppointmentStatus,
  occupiesSlot,
  triggersRebookRecall,
  type AppointmentStatus,
} from "./appointment"
import { saturdayOf, tehranInstant, tehranTimeOfDay } from "./date"

describe("dayWindow", () => {
  it("spans one Tehran day", () => {
    const w = dayWindow("2026-08-08")!
    expect(w.from.getTime()).toBe(Date.parse("2026-08-08T00:00:00+03:30"))
    expect(w.to.getTime()).toBe(Date.parse("2026-08-09T00:00:00+03:30"))
  })

  it("puts a late-evening Tehran slot inside its own day, not the next", () => {
    const w = dayWindow("2026-08-08")!
    // ۲۳:۳۰ تهران = ۲۰:۰۰ UTC — سرور UTC وگرنه آن را روز بعد می‌دید
    const lateSlot = Date.parse("2026-08-08T23:30:00+03:30")
    expect(lateSlot).toBeGreaterThanOrEqual(w.from.getTime())
    expect(lateSlot).toBeLessThan(w.to.getTime())
  })

  it("crosses month and year ends", () => {
    expect(dayWindow("2026-08-31")!.to.getTime()).toBe(Date.parse("2026-09-01T00:00:00+03:30"))
    expect(dayWindow("2026-12-31")!.to.getTime()).toBe(Date.parse("2027-01-01T00:00:00+03:30"))
  })

  it("rejects invalid input", () => {
    expect(dayWindow("not-a-date")).toBeNull()
    expect(dayWindow("2026-02-31")).toBeNull()
    expect(dayWindow("99999-01-01")).toBeNull()
  })
})

describe("occupiesSlot", () => {
  it("only live appointments hold the room", () => {
    expect(occupiesSlot("booked")).toBe(true)
    expect(occupiesSlot("confirmed")).toBe(true)
    expect(occupiesSlot("done")).toBe(true)
    expect(occupiesSlot("canceled")).toBe(false)
    expect(occupiesSlot("no_show")).toBe(false)
    expect(occupiesSlot("expired")).toBe(false)
  })

  it("fails closed on unknown status", () => {
    expect(occupiesSlot("weird" as AppointmentStatus)).toBe(false)
  })
})

describe("canTransitionAppointment", () => {
  it("moves forward and allows a no-op", () => {
    expect(canTransitionAppointment("booked", "confirmed")).toBe(true)
    expect(canTransitionAppointment("booked", "canceled")).toBe(true)
    expect(canTransitionAppointment("confirmed", "done")).toBe(true)
    // ویرایش زمان بدون تغییر وضعیت نباید خطا بدهد
    expect(canTransitionAppointment("done", "done")).toBe(true)
  })

  it("refuses to revive a terminal appointment", () => {
    expect(canTransitionAppointment("done", "booked")).toBe(false)
    expect(canTransitionAppointment("canceled", "confirmed")).toBe(false)
    expect(canTransitionAppointment("no_show", "done")).toBe(false)
    expect(canTransitionAppointment("expired", "booked")).toBe(false)
    expect(canTransitionAppointment("confirmed", "booked")).toBe(false)
  })

  it("allows ops expire from every open/stuck status", () => {
    for (const from of ["booked", "confirmed", "arrived", "in_visit"] as const) {
      expect(canTransitionAppointment(from, "expired")).toBe(true)
    }
  })

  it("fails closed on unknown status", () => {
    expect(canTransitionAppointment("weird" as AppointmentStatus, "done")).toBe(false)
  })
})

describe("expired vs cancel/no_show semantics", () => {
  it("expired is terminal, non-occupying, not a lost-rate or rebook trigger", () => {
    expect(isTerminalAppointmentStatus("expired")).toBe(true)
    expect(occupiesSlot("expired")).toBe(false)
    expect(isLostRateStatus("expired")).toBe(false)
    expect(triggersRebookRecall("expired")).toBe(false)
  })

  it("canceled and no_show remain lost-rate and rebook triggers", () => {
    expect(isLostRateStatus("canceled")).toBe(true)
    expect(isLostRateStatus("no_show")).toBe(true)
    expect(triggersRebookRecall("canceled")).toBe(true)
    expect(triggersRebookRecall("no_show")).toBe(true)
  })
})

describe("tehranInstant", () => {
  it("reads the clock time as Tehran, not as the process timezone", () => {
    // ۱۴:۳۰ تهران = ۱۱:۰۰ UTC — مستقل از timezone تست‌رانر
    expect(tehranInstant(new Date(2026, 7, 8), "14:30")!.toISOString()).toBe(
      "2026-08-08T11:00:00.000Z",
    )
  })

  it("round-trips through the display helper", () => {
    expect(tehranTimeOfDay(tehranInstant(new Date(2026, 7, 8), "۰۹:۰۵")!)).toBe("09:05")
  })

  it("returns null on invalid input instead of silently using midnight", () => {
    expect(tehranInstant(new Date(2026, 7, 8), "25:00")).toBeNull()
    expect(tehranInstant(new Date(2026, 7, 8), "09:70")).toBeNull()
    expect(tehranInstant(new Date(2026, 7, 8), "")).toBeNull()
  })
})

describe("saturdayOf", () => {
  it("snaps back to the Iranian week start", () => {
    // ۲۰۲۶-۰۸-۰۸ شنبه است
    expect(saturdayOf(new Date(2026, 7, 12)).getDate()).toBe(8)
    expect(saturdayOf(new Date(2026, 7, 8)).getDate()).toBe(8)
    expect(saturdayOf(new Date(2026, 7, 14)).getDate()).toBe(8)
  })
})

// دو وضعیت اصلی `V2` تا امروز صفر پوشش داشتند — یعنی برداشتنشان از
// `OCCUPYING_STATUSES` یا از جدول گذار هیچ تستی را قرمز نمی‌کرد
describe("گذارهای ویزیت زنده (arrived و in_visit)", () => {
  it("مسیر عادی صف: رزرو یا تأیید به رسیده، رسیده به در ویزیت، در ویزیت به انجام", () => {
    expect(canTransitionAppointment("booked", "arrived")).toBe(true)
    expect(canTransitionAppointment("confirmed", "arrived")).toBe(true)
    expect(canTransitionAppointment("arrived", "in_visit")).toBe(true)
    expect(canTransitionAppointment("in_visit", "done")).toBe(true)
  })

  it("لغو وسط ویزیت مجاز است — بیمار ممکن است وسط کار برود", () => {
    expect(canTransitionAppointment("in_visit", "canceled")).toBe(true)
  })

  it("از در ویزیت نه غیبت می‌خورد نه به صف برمی‌گردد؛ منقضی عملیاتی مجاز است", () => {
    expect(canTransitionAppointment("in_visit", "no_show")).toBe(false)
    expect(canTransitionAppointment("in_visit", "arrived")).toBe(false)
    expect(canTransitionAppointment("in_visit", "expired")).toBe(true)
  })

  it("برگشت به عقب از رسیده ممنوع است", () => {
    expect(canTransitionAppointment("arrived", "booked")).toBe(false)
    expect(canTransitionAppointment("arrived", "confirmed")).toBe(false)
  })

  it("هر دو وضعیت جا را اشغال می‌کنند — دلیل وجودشان همین است", () => {
    expect(occupiesSlot("arrived")).toBe(true)
    expect(occupiesSlot("in_visit")).toBe(true)
    expect(occupiesSlot("no_show")).toBe(false)
    expect(occupiesSlot("canceled")).toBe(false)
    expect(occupiesSlot("expired")).toBe(false)
  })
})

describe("reminderCallDay", () => {
  it("فردا، و پنج‌شنبه شنبه را می‌دهد", async () => {
    const { reminderCallDay, reminderCallDayLabel } = await import("./appointment")
    // سه‌شنبه ۲۰۲۶-۰۹-۲۹ ظهر تهران → چهارشنبه
    expect(reminderCallDay(new Date("2026-09-29T12:00:00+03:30"))).toBe("2026-09-30")
    expect(reminderCallDayLabel(new Date("2026-09-29T12:00:00+03:30"))).toBe("فردا")
    // پنج‌شنبه ۲۰۲۶-۱۰-۰۱ → شنبه ۲۰۲۶-۱۰-۰۳ (جمعه رد می‌شود)
    expect(reminderCallDay(new Date("2026-10-01T12:00:00+03:30"))).toBe("2026-10-03")
    expect(reminderCallDayLabel(new Date("2026-10-01T12:00:00+03:30"))).toBe("شنبه")
    // جمعه → شنبه (تقویمِ فردا؛ برچسب فردا)
    expect(reminderCallDay(new Date("2026-10-02T12:00:00+03:30"))).toBe("2026-10-03")
    expect(reminderCallDayLabel(new Date("2026-10-02T12:00:00+03:30"))).toBe("فردا")
    // مرزِ نیمه‌شب تهران: ۲۳:۳۰ سه‌شنبه هنوز سه‌شنبه است
    expect(reminderCallDay(new Date("2026-09-29T23:30:00+03:30"))).toBe("2026-09-30")
    // یکشنبه…چهارشنبه و شنبه: برچسب فردا
    for (const iso of [
      "2026-09-27T12:00:00+03:30", // یکشنبه
      "2026-09-28T12:00:00+03:30", // دوشنبه
      "2026-09-30T12:00:00+03:30", // چهارشنبه
      "2026-10-03T12:00:00+03:30", // شنبه
    ]) {
      expect(reminderCallDayLabel(new Date(iso))).toBe("فردا")
    }
  })
})
