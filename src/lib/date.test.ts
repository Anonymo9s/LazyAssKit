import { describe, expect, it } from "vitest"
import {
  ageFromBirthDate,
  fillDailySeries,
  formatJalali,
  formatJalaliDay,
  formatJalaliDayLong,
  formatJalaliLong,
  parseJalali,
  tehranIsoDate,
  tehranOffsetIso,
  tehranNow,
  toUtcIso,
} from "./date"

describe("fillDailySeries", () => {
  // مرزها نیمه‌شب تهران‌اند، پس `20:30 UTC` یعنی شروعِ روز بعد در تهران
  const currentFrom = new Date("2026-08-12T20:30:00.000Z")
  const from = new Date("2026-08-10T20:30:00.000Z")

  it("fills the gaps with zero instead of dropping the day", () => {
    const out = fillDailySeries([{ day: "2026-08-13", net: 3 }], from, 4, currentFrom)
    expect(out.map((p) => p.day)).toEqual(["2026-08-11", "2026-08-12", "2026-08-13", "2026-08-14"])
    expect(out.map((p) => p.net)).toEqual([0, 0, 3, 0])
  })

  it("splits previous from current on the range boundary", () => {
    const out = fillDailySeries([], from, 4, currentFrom)
    expect(out.map((p) => p.previous)).toEqual([true, true, false, false])
  })
})

describe("date", () => {
  it("formats with Persian digits by default", () => {
    expect(formatJalali(new Date(2026, 7, 8))).toBe("۱۴۰۵/۰۵/۱۷")
  })

  it("formats long form", () => {
    expect(formatJalaliLong(new Date(2026, 7, 8))).toBe("۱۷ مرداد ۱۴۰۵")
  })

  it("round-trips format -> parse", () => {
    const original = new Date(2026, 7, 8)
    const parsed = parseJalali(formatJalali(original))
    expect(parsed).not.toBeNull()
    expect(parsed?.getFullYear()).toBe(original.getFullYear())
    expect(parsed?.getMonth()).toBe(original.getMonth())
    expect(parsed?.getDate()).toBe(original.getDate())
  })

  it("returns null for invalid input", () => {
    expect(parseJalali("not a date")).toBeNull()
  })

  // این همان باگی است که سرورِ `UTC` را با مرورگرِ تهران ناسازگار می‌کرد:
  // `۲۰:۳۰` تهران هنوز روزِ قبلِ `UTC` است، پس تاریخِ رندرشده فرق می‌کرد
  it("tehranNow روزِ تهران را می‌دهد، نه روزِ timezone اجراکننده", () => {
    const at = new Date("2026-08-14T17:30:00Z") // ۲۱:۰۰ تهرانِ همان روز
    expect(formatJalaliLong(at)).toBe("۲۳ مرداد ۱۴۰۵")
    // با `new Date()` خام روی سرورِ `UTC` همین لحظه هنوز ۱۴ آگوست ساعت ۱۷ است
    // و اجزای محلی‌اش روز قبل را می‌دهد؛ `tehranNow` ساعت را جلو می‌برد
    expect(tehranNow(at).getHours()).toBe(21)
  })

  // بعد از ۲۰:۳۰ UTC هنوز همان روز UTC است ولی تهران فردا شده —
  // `formatJalali` و `tehranIsoDate` و برچسب روزِ صندوق باید یکی بمانند
  it("formatJalali / tehranIsoDate / formatJalaliDay یک روزِ تهران می‌دهند", () => {
    const at = new Date("2026-11-20T20:42:00Z") // ۰۰:۱۲ تهرانِ ۲۱ نوامبر = ۳۰ آبان
    expect(tehranIsoDate(at)).toBe("2026-11-21")
    expect(formatJalali(at)).toBe("۱۴۰۵/۰۸/۳۰")
    expect(formatJalaliDay("2026-11-21")).toBe("۱۴۰۵/۰۸/۳۰")
    expect(formatJalaliDayLong("2026-11-21")).toBe("۳۰ آبان ۱۴۰۵")
    // روزِ قبلِ تقویم تهران
    expect(formatJalaliDay("2026-11-19")).toBe("۱۴۰۵/۰۸/۲۸")
    expect(formatJalaliDay("2026-11-20")).toBe("۱۴۰۵/۰۸/۲۹")
  })

  it("formatJalaliDay ورودی بد را خالی می‌دهد", () => {
    expect(formatJalaliDay("")).toBe("")
    expect(formatJalaliDay("1405/08/30")).toBe("")
    expect(formatJalaliDay("2026-11-31")).toBe("")
  })

  it("ageFromBirthDate تولدِ نرسیدهٔ امسال را یک سال کم می‌کند", () => {
    // امروزِ تست ثابت نیست، پس سن را نسبت به همین امروز می‌سنجیم
    const today = tehranNow()
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const born30 = new Date(today.getFullYear() - 30, today.getMonth(), today.getDate())
    expect(ageFromBirthDate(iso(born30))).toBe(30)
    // یک روز بعدِ امروز یعنی تولد امسال هنوز نرسیده
    const notYet = new Date(today.getFullYear() - 30, today.getMonth(), today.getDate() + 1)
    expect(ageFromBirthDate(iso(notYet))).toBe(29)
  })

  it("ageFromBirthDate ورودی بد را null می‌دهد، نه صفر", () => {
    expect(ageFromBirthDate(null)).toBeNull()
    expect(ageFromBirthDate("")).toBeNull()
    expect(ageFromBirthDate("خراب")).toBeNull()
    expect(ageFromBirthDate("1800-01-01")).toBeNull()
  })

  it("converts to UTC ISO string", () => {
    const d = new Date(Date.UTC(2026, 7, 8, 12, 0, 0))
    expect(toUtcIso(d)).toBe("2026-08-08T12:00:00.000Z")
  })

  it("keeps an explicit Tehran offset for wall-clock follow-up time", () => {
    const date = new Date(2026, 8, 20)
    expect(tehranOffsetIso(date, "۰۹:۱۵")).toBe("2026-09-20T09:15:00+03:30")
    expect(tehranOffsetIso(date, "24:00")).toBeNull()
  })
})
