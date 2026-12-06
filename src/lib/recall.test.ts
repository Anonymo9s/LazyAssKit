import { describe, expect, it } from "vitest"
import {
  daysUntil,
  recallDueLabel,
  recallStateLabel,
  recallWorkBucket,
  weeklyOpenStateDefault,
} from "./recall"

describe("daysUntil", () => {
  // مبنا روزِ دیواری تهران است؛ ساعتِ داخل روز نباید عدد را جابه‌جا کند
  const now = new Date("2026-08-14T09:00:00Z") // ۱۲:۳۰ تهران

  it("روزهای مانده را می‌شمارد، نه ساعت‌ها", () => {
    expect(daysUntil("2026-08-21T04:00:00Z", now)).toBe(7)
    expect(daysUntil("2026-08-21T20:00:00Z", now)).toBe(7)
    expect(daysUntil("2026-08-15T02:00:00Z", now)).toBe(1)
    // ‏`۲۳:۰۰ UTC` چهاردهم = `۰۲:۳۰` تهرانِ **پانزدهم**، پس «فردا»ست نه «امروز»
    expect(daysUntil("2026-08-14T23:00:00Z", now)).toBe(1)
  })

  it("سررسیدگذشته منفی می‌دهد", () => {
    expect(daysUntil("2026-08-11T09:00:00Z", now)).toBe(-3)
  })

  it("مرز نیمه‌شب تهران است نه UTC", () => {
    // ۲۰:۳۰ تهرانِ ۱۴ آگوست = ۱۷:۰۰ UTC همان روز → هنوز «امروز»
    expect(daysUntil("2026-08-14T17:00:00Z", now)).toBe(0)
    // ۰۰:۳۰ تهرانِ ۱۵ آگوست = ۲۱:۰۰ UTC چهاردهم → «فردا»
    expect(daysUntil("2026-08-14T21:00:00Z", now)).toBe(1)
  })
})

describe("recallDueLabel", () => {
  it("جملهٔ منشی را با ارقام فارسی می‌سازد", () => {
    expect(recallDueLabel("touch_up", 7)).toBe("۷ روز دیگر زمان ترمیم است")
    expect(recallDueLabel("repeat", 7)).toBe("۷ روز دیگر نوبت تزریق دوم است")
    expect(recallDueLabel("touch_up", 1)).toBe("فردا زمان ترمیم است")
    expect(recallDueLabel("touch_up", 0)).toBe("امروز زمان ترمیم است")
    expect(recallDueLabel("repeat", -3)).toBe("۳ روز از نوبت تزریق دوم گذشته")
  })
})

describe("recallWorkBucket", () => {
  it("پیگیری باز را دقیقاً در سطل کاری درست می‌گذارد", () => {
    expect(recallWorkBucket("open", null, -1)).toBe("overdue")
    expect(recallWorkBucket("open", null, 0)).toBe("today")
    expect(recallWorkBucket("open", null, 1)).toBe("next")
    expect(recallWorkBucket("open", null, 7)).toBe("next")
    expect(recallWorkBucket("open", null, 8)).toBeNull()
  })

  it("رویداد را منتظر نتیجه و وضعیت پایانی را خارج میز می‌گذارد", () => {
    expect(recallWorkBucket("open", "call", -3)).toBe("waiting")
    expect(recallWorkBucket("open", "sms", 0)).toBe("waiting")
    expect(recallWorkBucket("open", "whatsapp", 5)).toBe("waiting")
    expect(recallWorkBucket("booked", null, 0)).toBeNull()
    expect(recallWorkBucket("dismissed", "result", 0)).toBeNull()
  })

  it("تعویق را با سررسید می‌چیند، نه با اقدام قدیمی", () => {
    expect(recallWorkBucket("snoozed", "call", 5)).toBe("next")
  })
})
import {
  canTransitionRecallState,
  isClosedRecallState,
  stateAfterContactOutcome,
  weekWindow,
  type RecallState,
} from "./recall"

describe("canTransitionRecallState", () => {
  it("گذارهای وضعیت اصلی را می‌پذیرد", () => {
    expect(canTransitionRecallState("open", "snoozed")).toBe(true)
    expect(canTransitionRecallState("open", "booked")).toBe(true)
    expect(canTransitionRecallState("snoozed", "open")).toBe(true)
    expect(canTransitionRecallState("snoozed", "dismissed")).toBe(true)
  })

  it("rejects backward and out-of-terminal moves", () => {
    expect(canTransitionRecallState("booked", "dismissed")).toBe(false)
    expect(canTransitionRecallState("dismissed", "booked")).toBe(false)
    expect(canTransitionRecallState("open", "open")).toBe(false)
  })

  it("fails closed on unknown status", () => {
    expect(canTransitionRecallState("weird" as RecallState, "booked")).toBe(false)
  })
})

describe("isClosedRecallState", () => {
  it("only booked and dismissed are terminal", () => {
    expect(isClosedRecallState("booked")).toBe(true)
    expect(isClosedRecallState("dismissed")).toBe(true)
    expect(isClosedRecallState("open")).toBe(false)
    expect(isClosedRecallState("snoozed")).toBe(false)
  })
})

describe("recallStateLabel", () => {
  it("shows منقضی for ops-cleanup dismissals", () => {
    expect(
      recallStateLabel("dismissed", "منقضی — پاکسازی عملیاتی (پیگیری‌های سررسید تا ۳۰ آبان ۱۴۰۵)"),
    ).toBe("منقضی")
    expect(recallStateLabel("dismissed", "منقضی — پاکسازی عملیاتی")).toBe("منقضی")
  })

  it("keeps منصرف شد for ordinary dismissals", () => {
    expect(recallStateLabel("dismissed", "درخواست مراجع")).toBe("منصرف شد")
    expect(recallStateLabel("dismissed", null)).toBe("منصرف شد")
    expect(recallStateLabel("dismissed", "")).toBe("منصرف شد")
  })

  it("does not relabel non-dismissed states", () => {
    expect(recallStateLabel("open", "منقضی — پاکسازی عملیاتی")).toBe("باز")
    expect(recallStateLabel("booked", null)).toBe("نوبت گرفت")
  })
})

describe("weeklyOpenStateDefault", () => {
  it("defaults weekly to open/snoozed only", () => {
    expect(weeklyOpenStateDefault({})).toBe(true)
    expect(weeklyOpenStateDefault({ includeClosed: false })).toBe(true)
  })

  it("skips default when includeClosed or explicit state", () => {
    expect(weeklyOpenStateDefault({ includeClosed: true })).toBe(false)
    expect(weeklyOpenStateDefault({ state: "dismissed" })).toBe(false)
    expect(weeklyOpenStateDefault({ state: "open", includeClosed: true })).toBe(false)
  })
})

describe("stateAfterContactOutcome", () => {
  it("فقط تماس مجدد را موکول می‌کند", () => {
    expect(stateAfterContactOutcome("callback")).toBe("snoozed")
    expect(stateAfterContactOutcome("answered")).toBe("open")
    expect(stateAfterContactOutcome("no_answer")).toBe("open")
    expect(stateAfterContactOutcome("switched_off")).toBe("open")
    expect(stateAfterContactOutcome("wrong_number")).toBe("open")
  })
})

describe("weekWindow", () => {
  it("snaps to the Saturday-start week containing the date", () => {
    // 2026-08-08 = شنبه
    const w = weekWindow("2026-08-12")!
    expect(w.from.getTime()).toBe(Date.parse("2026-08-08T00:00:00+03:30"))
    expect(w.to.getTime()).toBe(Date.parse("2026-08-15T00:00:00+03:30"))
  })

  it("a Saturday is its own week start", () => {
    const w = weekWindow("2026-08-08")!
    expect(w.from.getTime()).toBe(Date.parse("2026-08-08T00:00:00+03:30"))
  })

  it("uses Tehran midnight regardless of process timezone", () => {
    // سررسید ۲۳:۳۰ جمعه‌شب تهران = ۲۰:۰۰ UTC روز قبل — باید داخل هفتهٔ قبل بماند
    const w = weekWindow("2026-08-08")!
    const fridayLateTehran = Date.parse("2026-08-07T23:30:00+03:30")
    expect(fridayLateTehran).toBeLessThan(w.from.getTime())
    // و ۰۰:۳۰ بامداد شنبه تهران داخل همین هفته است
    expect(Date.parse("2026-08-08T00:30:00+03:30")).toBeGreaterThan(w.from.getTime())
  })

  it("rejects invalid input", () => {
    expect(weekWindow("not-a-date")).toBeNull()
    expect(weekWindow("2026-02-31")).toBeNull()
  })
})

describe("recallSuppressed", () => {
  it("لاین خاموش همیشه سرکوب می‌کند", async () => {
    const { recallSuppressed } = await import("./recall")
    expect(recallSuppressed({ recallsEnabled: false, ownsClients: false }, null, "a")).toBe(true)
    expect(recallSuppressed({ recallsEnabled: false, ownsClients: true }, "a", "a")).toBe(true)
  })

  it("ownsClients + خدمت همان لاین → سرکوب؛ لاین دیگر → خیر", async () => {
    const { recallSuppressed } = await import("./recall")
    expect(recallSuppressed({ recallsEnabled: true, ownsClients: true }, "a", "a")).toBe(true)
    expect(recallSuppressed({ recallsEnabled: true, ownsClients: true }, "b", "a")).toBe(false)
    expect(recallSuppressed({ recallsEnabled: true, ownsClients: true }, null, "a")).toBe(false)
  })

  it("بدون ownsClients، خدمت هم‌لاینی همچنان پیگیری کلینیک می‌سازد", async () => {
    const { recallSuppressed } = await import("./recall")
    expect(recallSuppressed({ recallsEnabled: true, ownsClients: false }, "a", "a")).toBe(false)
    expect(recallSuppressed({ recallsEnabled: true, ownsClients: false }, null, "a")).toBe(false)
  })
})
