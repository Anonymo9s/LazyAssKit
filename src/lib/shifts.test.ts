import { describe, expect, it } from "vitest"
import {
  buildAvailability,
  DEFAULT_SCHEDULE,
  isClosed,
  loadLevel,
  parseSchedule,
  shiftIndexOf,
  shiftSlots,
  shiftWindow,
  weekDates,
} from "./shifts"

describe("parseSchedule ترتیب شیفت", () => {
  it("شیفت‌ها به ترتیب ساعت شروع برمی‌گردند، حتی اگر پیکربندی وارونه باشد", () => {
    const s = parseSchedule({
      shifts: [
        { key: "morning", from: "16:00", to: "20:00" },
        { key: "evening", from: "09:00", to: "15:00" },
      ],
    })
    expect(s.shifts.map((x) => x.from)).toEqual(["09:00", "16:00"])
    expect(s.shifts.map((x) => x.key)).toEqual(["evening", "morning"])
  })
})

describe("shiftIndexOf", () => {
  it("با دو شیفت همان مرز ۱۵ را می‌دهد", () => {
    expect(shiftIndexOf([9, 15], 9)).toBe(0)
    expect(shiftIndexOf([9, 15], 14)).toBe(0)
    expect(shiftIndexOf([9, 15], 15)).toBe(1)
    expect(shiftIndexOf([9, 15], 20)).toBe(1)
  })

  it("شیفت سوم سطل خودش را می‌گیرد", () => {
    expect(shiftIndexOf([8, 14, 19], 13)).toBe(0)
    expect(shiftIndexOf([8, 14, 19], 18)).toBe(1)
    expect(shiftIndexOf([8, 14, 19], 19)).toBe(2)
  })

  it("ساعت بیرون از هر شیفت گم نمی‌شود", () => {
    expect(shiftIndexOf([9, 15], 6)).toBe(0)
    expect(shiftIndexOf([9, 15], 23)).toBe(1)
  })
})

describe("parseSchedule", () => {
  it("پیکربندی خالی به پیش‌فرض برمی‌گردد", () => {
    expect(parseSchedule({})).toEqual(DEFAULT_SCHEDULE)
    expect(parseSchedule(null)).toEqual(DEFAULT_SCHEDULE)
  })

  it("ساعت شیفت از config خوانده می‌شود", () => {
    const s = parseSchedule({ shifts: [{ key: "morning", from: "08:00", to: "14:00" }] })
    expect(s.shifts[0]).toEqual({ key: "morning", label: "صبح", from: "08:00", to: "14:00" })
    // فهرست شیفت‌ها **جایگزین** می‌شود، نه ادغام: تنها راهی که کلینیک بتواند
    // شیفت کم یا زیاد کند همین است (`v1.21`)
    expect(s.shifts).toHaveLength(1)
  })

  it("شیفت سوم پذیرفته می‌شود و به ترتیب ساعت می‌نشیند", () => {
    const s = parseSchedule({
      shifts: [
        { key: "night", label: "شب", from: "21:00", to: "23:30" },
        { key: "morning", label: "صبح", from: "09:00", to: "15:00" },
        { key: "evening", label: "عصر", from: "15:00", to: "21:00" },
      ],
    })
    expect(s.shifts.map((x) => x.key)).toEqual(["morning", "evening", "night"])
    // `shiftIndexOf` روی همین ترتیب حساب می‌کند؛ ساعت ۲۲ باید در شیفت سوم بیفتد
    const starts = s.shifts.map((x) => Number(x.from.slice(0, 2)))
    expect(shiftIndexOf(starts, 22)).toBe(2)
  })

  it("کلید تکراری فقط یک بار می‌آید", () => {
    const s = parseSchedule({
      shifts: [
        { key: "morning", from: "09:00", to: "15:00" },
        { key: "morning", from: "10:00", to: "16:00" },
      ],
    })
    expect(s.shifts).toHaveLength(1)
    expect(s.shifts[0]?.from).toBe("09:00")
  })

  it("ردیف بی‌کلید کنار گذاشته می‌شود", () => {
    const s = parseSchedule({ shifts: [{ from: "09:00", to: "15:00" }] })
    // چیزی نماند، پس کل پیش‌فرض برمی‌گردد
    expect(s.shifts).toEqual(DEFAULT_SCHEDULE.shifts)
  })

  it("ساعت وارونه یا خراب به پیش‌فرض برمی‌گردد", () => {
    const reversed = parseSchedule({ shifts: [{ key: "morning", from: "15:00", to: "09:00" }] })
    expect(reversed.shifts[0]?.from).toBe("09:00")
    const junk = parseSchedule({ shifts: [{ key: "evening", from: "25:00", to: "ساعت" }] })
    expect(junk.shifts[1]).toEqual(DEFAULT_SCHEDULE.shifts[1])
  })

  it("مرز شلوغی وارونه پذیرفته نمی‌شود", () => {
    // busy <= quiet سطح «متوسط» را ناممکن می‌کرد
    expect(parseSchedule({ load: { quiet: 9, busy: 2 } }).load).toEqual(DEFAULT_SCHEDULE.load)
    expect(parseSchedule({ load: { quiet: 2, busy: 9 } }).load).toEqual({
      quiet: 2,
      busy: 9,
      reference: 12,
    })
  })

  it("مخرج نمایشی از config می‌آید و صفر رد می‌شود", () => {
    expect(parseSchedule({ load: { reference: 20 } }).load.reference).toBe(20)
    // مخرج صفر تقسیم را می‌شکست و `۷/۰` بی‌معنی بود
    expect(parseSchedule({ load: { reference: 0 } }).load.reference).toBe(12)
    // مرز وارونه هم نباید مخرج درست را دور بیندازد
    expect(parseSchedule({ load: { quiet: 9, busy: 2, reference: 20 } }).load.reference).toBe(20)
  })

  it("تاریخ تعطیل بدقالب دور ریخته می‌شود", () => {
    const s = parseSchedule({ closed_dates: ["2026-03-21", "1405/01/01", 7] })
    expect(s.closedDates).toEqual(["2026-03-21"])
  })

  it("روز هفتگی بدقالب کلینیک را جمعه‌ها باز نمی‌کند", () => {
    // رشتهٔ "5" و عدد 7 هر دو رد می‌شوند؛ نتیجهٔ خالی یعنی خرابی، نه «تعطیلی ندارد»
    expect(parseSchedule({ closed_weekdays: ["5"] }).closedWeekdays).toEqual([5])
    expect(parseSchedule({ closed_weekdays: [7] }).closedWeekdays).toEqual([5])
    // آرایهٔ عمداً خالی محترم است
    expect(parseSchedule({ closed_weekdays: [] }).closedWeekdays).toEqual([])
    // مقدار درست عبور می‌کند
    expect(parseSchedule({ closed_weekdays: [5, 4] }).closedWeekdays).toEqual([5, 4])
  })
})

describe("isClosed", () => {
  const schedule = parseSchedule({ closed_dates: ["2026-03-21"] })

  it("جمعه تعطیل است و شنبه نه", () => {
    expect(isClosed("2026-08-14", schedule)).toBe(true) // جمعه
    expect(isClosed("2026-08-15", schedule)).toBe(false) // شنبه
  })

  it("تاریخ خاص تعطیل است", () => {
    expect(isClosed("2026-03-21", schedule)).toBe(true)
  })

  it("روزِ هفته از تهران خوانده می‌شود نه UTC", () => {
    // ۲۰۲۶-۰۸-۱۴ در تهران جمعه است؛ خواندن نیمه‌شبِ UTC آن را پنجشنبه می‌داد
    expect(new Date("2026-08-14T00:00:00Z").getUTCDay()).toBe(5)
    expect(isClosed("2026-08-14", schedule)).toBe(true)
  })
})

describe("shiftWindow", () => {
  it("بازه روی مرز تهران می‌نشیند", () => {
    const w = shiftWindow("2026-08-15", DEFAULT_SCHEDULE.shifts[0]!)
    expect(w.from.toISOString()).toBe("2026-08-15T05:30:00.000Z") // ۰۹:۰۰ تهران
    expect(w.to.toISOString()).toBe("2026-08-15T11:30:00.000Z") // ۱۵:۰۰ تهران
  })

  it("دو شیفت هم‌پوشانی ندارند", () => {
    const morning = shiftWindow("2026-08-15", DEFAULT_SCHEDULE.shifts[0]!)
    const evening = shiftWindow("2026-08-15", DEFAULT_SCHEDULE.shifts[1]!)
    expect(morning.to.getTime()).toBe(evening.from.getTime())
  })
})

describe("loadLevel", () => {
  const load = { quiet: 3, busy: 8, reference: 12 }
  it("مرزها شامل‌اند", () => {
    expect(loadLevel(0, load)).toBe("quiet")
    expect(loadLevel(3, load)).toBe("quiet")
    expect(loadLevel(4, load)).toBe("normal")
    expect(loadLevel(7, load)).toBe("normal")
    expect(loadLevel(8, load)).toBe("busy")
    // سقف نیست — عدد بزرگ هم فقط «شلوغ» است
    expect(loadLevel(99, load)).toBe("busy")
  })
})

describe("shiftSlots", () => {
  it("گام سی‌دقیقه‌ای، پایان شیفت شامل نیست", () => {
    const slots = shiftSlots({ key: "morning", label: "صبح", from: "09:00", to: "11:00" }, 30)
    expect(slots).toEqual(["09:00", "09:30", "10:00", "10:30"])
  })

  it("نوبتِ بلندتر از شیفت هیچ اسلاتی نمی‌دهد", () => {
    expect(shiftSlots({ key: "evening", label: "عصر", from: "15:00", to: "16:00" }, 90)).toEqual([])
  })

  it("اسلاتی که پایانش از شیفت بیرون بزند حذف می‌شود", () => {
    // شیفت ۹ تا ۱۵ با مدت ۵۰ دقیقه: 14:00 تا 14:50 آخرین جای کامل است؛
    // اسلات بعدی 14:50 تا 15:40 می‌شد که ۴۰ دقیقه‌اش داخل شیفت عصر بود
    const slots = shiftSlots(DEFAULT_SCHEDULE.shifts[0]!, 50)
    expect(slots.at(-1)).toBe("14:00")
  })

  it("گام صفر حلقهٔ بی‌پایان نمی‌سازد", () => {
    expect(shiftSlots(DEFAULT_SCHEDULE.shifts[0]!, 0).length).toBe(6 * 60)
  })
})

describe("buildAvailability", () => {
  const schedule = parseSchedule({})
  const roster = [
    { providerName: "دکتر ج", weekday: 6, shiftKey: "morning" }, // شنبه صبح
    { providerName: "دکتر د", weekday: 6, shiftKey: "morning" },
    { providerName: "دکتر نمونه", weekday: 0, shiftKey: "evening" }, // یک‌شنبه عصر
  ]

  it("نام کارت شیفت از برنامه می‌آید نه از نوبت‌ها", () => {
    // هفتهٔ کاملاً خالی: کارت باید همچنان نام داشته باشد
    const days = buildAvailability("2026-08-15", schedule, [], roster)
    const satMorning = days[0]?.shifts.find((s) => s.key === "morning")
    expect(satMorning?.providers).toEqual(["دکتر ج", "دکتر د"])
    expect(satMorning?.count).toBe(0)
    expect(days[0]?.shifts.find((s) => s.key === "evening")?.providers).toEqual([])
    expect(days[1]?.shifts.find((s) => s.key === "evening")?.providers).toEqual(["دکتر نمونه"])
  })

  it("نوبت در شیفت درست شمرده می‌شود", () => {
    const booked = [
      {
        startsAt: "2026-08-15T06:00:00.000Z", // ۰۹:۳۰ تهران شنبه — صبح
        endsAt: "2026-08-15T06:30:00.000Z",
        providerId: "p1",
        providerName: "دکتر ج",
        patientName: "الف",
        serviceName: "فیشال",
      },
      {
        startsAt: "2026-08-15T13:00:00.000Z", // ۱۶:۳۰ تهران شنبه — عصر
        endsAt: "2026-08-15T13:30:00.000Z",
        providerId: "p2",
        providerName: "دکتر د",
        patientName: "ب",
        serviceName: "لیزر",
      },
    ]
    const days = buildAvailability("2026-08-15", schedule, booked, roster)
    expect(days[0]?.shifts.find((s) => s.key === "morning")?.count).toBe(1)
    expect(days[0]?.shifts.find((s) => s.key === "evening")?.count).toBe(1)
    // نوبتِ شنبه نباید در روز دیگری بیفتد
    expect(days[1]?.shifts.reduce((n, s) => n + s.count, 0)).toBe(0)
  })

  it("ردیف لغوشده در فهرست می‌ماند ولی شمرده نمی‌شود", () => {
    const booked = [
      {
        startsAt: "2026-08-15T06:00:00.000Z", // ۰۹:۳۰ تهران شنبه — صبح
        endsAt: "2026-08-15T06:30:00.000Z",
        providerId: "p1",
        providerName: "دکتر ج",
        status: "canceled" as const,
      },
      {
        startsAt: "2026-08-15T07:00:00.000Z",
        endsAt: "2026-08-15T07:30:00.000Z",
        providerId: "p1",
        providerName: "دکتر ج",
        status: "in_visit" as const,
      },
    ]
    const morning = buildAvailability("2026-08-15", schedule, booked, roster)[0]?.shifts.find(
      (s) => s.key === "morning",
    )
    expect(morning?.count).toBe(1)
    expect(morning?.booked).toHaveLength(2)
  })

  it("جمعه تعطیل است ولی شیفت‌هایش هنوز در پاسخ‌اند", () => {
    const days = buildAvailability("2026-08-15", schedule, [], roster)
    expect(days[6]?.closed).toBe(true)
    expect(days[6]?.shifts).toHaveLength(2)
  })
})

describe("weekDates", () => {
  it("هفت روز پیاپی از شنبه", () => {
    expect(weekDates("2026-08-15")).toEqual([
      "2026-08-15",
      "2026-08-16",
      "2026-08-17",
      "2026-08-18",
      "2026-08-19",
      "2026-08-20",
      "2026-08-21",
    ])
  })
})
