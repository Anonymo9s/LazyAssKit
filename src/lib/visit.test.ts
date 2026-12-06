import { describe, expect, it } from "vitest"
import {
  canCloseCashDay,
  canCloseDay,
  cashDayCloseBlockers,
  nextInQueue,
  packBreakdown,
  queueOrder,
  visitHref,
  visitTotals,
} from "./visit"

describe("visitTotals", () => {
  it("پیش‌پرداخت را پول گرفته‌شده حساب می‌کند", () => {
    const t = visitTotals({
      prepaidAmount: 5_000_000,
      services: [{ amount: 22_000_000, discount: 2_000_000 }],
      payments: [],
    })
    expect(t.total).toBe(20_000_000)
    expect(t.paid).toBe(5_000_000)
    expect(t.remaining).toBe(15_000_000)
    expect(t.settled).toBe(false)
  })

  it("تخفیف مدیر بدهی را می‌بندد بدون اینکه پول بگیرد", () => {
    const t = visitTotals({
      prepaidAmount: 0,
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [
        { kind: "payment", amount: 6_000_000 },
        { kind: "discount", amount: 4_000_000 },
      ],
    })
    expect(t.paid).toBe(6_000_000)
    expect(t.discount).toBe(4_000_000)
    expect(t.remaining).toBe(0)
    expect(t.settled).toBe(true)
  })

  it("اضافه‌دریافت باقی‌ماندهٔ منفی نمی‌سازد", () => {
    const t = visitTotals({
      prepaidAmount: 12_000_000,
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [],
    })
    expect(t.remaining).toBe(0)
  })

  it("ویزیت بدون خدمت ثبت‌شده صفر است، نه بدهکار", () => {
    expect(visitTotals({ prepaidAmount: 0, services: [], payments: [] }).remaining).toBe(0)
  })
})

describe("queueOrder", () => {
  it("رسیده‌ها جلوتر از نرسیده‌ها می‌نشینند، هر گروه به ترتیب ساعت", () => {
    const rows = [
      { id: "b9", status: "booked" as const, startsAt: "2026-08-10T05:30:00.000Z" },
      { id: "a10", status: "arrived" as const, startsAt: "2026-08-10T06:30:00.000Z" },
      { id: "a11", status: "arrived" as const, startsAt: "2026-08-10T07:30:00.000Z" },
    ]
    expect(queueOrder(rows).map((r) => r.id)).toEqual(["a10", "a11", "b9"])
  })
})

describe("canCloseDay", () => {
  it("یک نوبت تسویه‌نشده، بستن روز را می‌بندد", () => {
    expect(canCloseDay([{ settled: true }, { settled: false }])).toBe(false)
    expect(canCloseDay([{ settled: true }, { settled: true }])).toBe(true)
    expect(canCloseDay([])).toBe(true)
  })
})

describe("canCloseCashDay", () => {
  it("rejects open clinical visits even when money is settled", () => {
    expect(
      canCloseCashDay([
        { status: "in_visit", unconfirmed: 0 },
        { status: "done", unconfirmed: 0 },
      ]),
    ).toBe(false)
    expect(cashDayCloseBlockers([{ status: "arrived", unconfirmed: 0 }])).toEqual({
      open: 1,
      unconfirmed: 0,
    })
  })

  it("rejects unconfirmed services on done visits", () => {
    expect(canCloseCashDay([{ status: "done", unconfirmed: 2 }])).toBe(false)
    expect(cashDayCloseBlockers([{ status: "done", unconfirmed: 1 }])).toEqual({
      open: 0,
      unconfirmed: 1,
    })
  })

  it("allows unpaid-but-confirmed done visits (remaining goes to debts)", () => {
    expect(canCloseCashDay([{ status: "done", unconfirmed: 0 }])).toBe(true)
    expect(
      canCloseCashDay([
        { status: "done", unconfirmed: 0 },
        { status: "canceled", unconfirmed: 0 },
        { status: "no_show", unconfirmed: 0 },
      ]),
    ).toBe(true)
    expect(canCloseCashDay([])).toBe(true)
  })
})

describe("تأیید پذیرش (v1.15)", () => {
  it("خدمت تأییدنشده مبلغ را می‌آورد ولی تسویه را می‌بندد", () => {
    const t = visitTotals({
      prepaidAmount: 1_000_000,
      services: [{ amount: 1_000_000, discount: 0, confirmed: false }],
      payments: [],
    })
    expect(t.total).toBe(1_000_000)
    expect(t.remaining).toBe(0)
    expect(t.unconfirmed).toBe(1)
    expect(t.settled).toBe(false)
  })

  it("بعد از تأیید، همان نوبت تسویه می‌شود", () => {
    const t = visitTotals({
      prepaidAmount: 1_000_000,
      services: [{ amount: 1_000_000, discount: 0, confirmed: true }],
      payments: [],
    })
    expect(t.unconfirmed).toBe(0)
    expect(t.settled).toBe(true)
  })

  it("رکورد قدیمیِ بدون فیلد تأیید، تسویه را نمی‌بندد", () => {
    const t = visitTotals({ prepaidAmount: 0, services: [{ amount: 0, discount: 0 }], payments: [] })
    expect(t.settled).toBe(true)
  })
})

describe("packBreakdown", () => {
  it("۵ ویال با نسبت ۲ یعنی ۲ جعبه و ۱ ویال", () => {
    expect(packBreakdown(5, 2)).toEqual({ packs: 2, rest: 1 })
  })

  it("نسبت خالی یا یک، تفکیک ندارد", () => {
    expect(packBreakdown(5, null)).toBeNull()
    expect(packBreakdown(5, 1)).toBeNull()
  })
})

// این سه، سه نقصِ واقعیِ بازبینی ۲۰۲۶-۰۸-۱۰ را میخ می‌کنند
describe("visitTotals — باقی‌ماندهٔ شبح", () => {
  it("پول گرفته‌شده روی خودِ رکورد خدمت هم پول است", () => {
    const t = visitTotals({
      services: [{ amount: 10_000_000, discount: 0, paidAmount: 10_000_000 }],
      payments: [],
    })
    expect(t.paid).toBe(10_000_000)
    expect(t.remaining).toBe(0)
    expect(t.settled).toBe(true)
  })

  it("جلسهٔ دورهٔ پیش‌خریدشده نه بدهی می‌سازد نه دریافتی", () => {
    const t = visitTotals({
      services: [
        { amount: 8_000_000, discount: 0, fromPackage: true },
        { amount: 2_000_000, discount: 0 },
      ],
      payments: [{ kind: "payment", amount: 2_000_000 }],
    })
    expect(t.total).toBe(2_000_000)
    expect(t.remaining).toBe(0)
  })

  it("چند ردیف خدمت و چند ردیف پرداخت با هم جمع می‌شوند", () => {
    const t = visitTotals({
      services: [
        { amount: 5_000_000, discount: 1_000_000 },
        { amount: 3_000_000, discount: 0 },
      ],
      payments: [
        { kind: "payment", amount: 2_000_000 },
        { kind: "payment", amount: 1_000_000 },
        { kind: "discount", amount: 500_000 },
      ],
    })
    expect(t.total).toBe(7_000_000)
    expect(t.paid).toBe(3_000_000)
    expect(t.discount).toBe(500_000)
    expect(t.remaining).toBe(3_500_000)
  })
})

describe("visitTotals — ص2 deposit payment-rail", () => {
  it("does not double-count deposit: payment when prepaidAmount mirrors the hold", () => {
    const t = visitTotals({
      prepaidAmount: 2_000_000,
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [
        {
          kind: "payment",
          amount: 2_000_000,
          reference: "deposit:11111111-1111-4111-8111-111111111111",
        },
      ],
    })
    expect(t.paid).toBe(2_000_000)
    expect(t.remaining).toBe(8_000_000)
  })

  it("uses prepaid mirror after cancel refund (excludes deposit_refund line)", () => {
    const id = "11111111-1111-4111-8111-111111111111"
    const t = visitTotals({
      prepaidAmount: 0,
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [
        { kind: "payment", amount: 2_000_000, reference: `deposit:${id}` },
        { kind: "refund", amount: 2_000_000, reference: `deposit_refund:${id}` },
      ],
    })
    expect(t.paid).toBe(0)
  })

  it("partial refund: prepaid remainder is net (refund line not double-subtracted)", () => {
    const id = "11111111-1111-4111-8111-111111111111"
    const t = visitTotals({
      prepaidAmount: 1_000_000,
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [
        { kind: "payment", amount: 3_000_000, reference: `deposit:${id}` },
        { kind: "refund", amount: 2_000_000, reference: `deposit_refund:${id}` },
      ],
    })
    expect(t.paid).toBe(1_000_000)
  })
})

describe("visitTotals — ص1 ledger cutover", () => {
  it("ledgerPaidNet replaces prepaid+record+payments so the same rial is not stacked", () => {
    const stacked = visitTotals({
      prepaidAmount: 10_000_000,
      services: [{ amount: 10_000_000, discount: 0, paidAmount: 0 }],
      payments: [{ kind: "payment", amount: 10_000_000 }],
    })
    expect(stacked.paid).toBe(20_000_000)

    const cutover = visitTotals({
      prepaidAmount: 10_000_000,
      services: [{ amount: 10_000_000, discount: 0, paidAmount: 0 }],
      payments: [{ kind: "payment", amount: 10_000_000 }],
      ledgerPaidNet: 10_000_000,
    })
    expect(cutover.paid).toBe(10_000_000)
    expect(cutover.remaining).toBe(0)
  })
})

describe("visitTotals — استرداد (v1.30)", () => {
  it("استرداد از پول گرفته‌شده کم می‌شود و بدهی را برمی‌گرداند", () => {
    const t = visitTotals({
      services: [{ amount: 10_000_000, discount: 0 }],
      payments: [
        { kind: "payment", amount: 10_000_000 },
        { kind: "refund", amount: 4_000_000 },
      ],
    })
    expect(t.paid).toBe(6_000_000)
    expect(t.remaining).toBe(4_000_000)
    expect(t.settled).toBe(false)
  })

  it("اصلاحِ اضافه‌دریافت: بعد از استرداد، تسویه می‌ماند", () => {
    // ۵۰ به‌جای ۵ تایپ شده بود؛ ۴۵ برگشت — remaining باید صفر بماند
    const t = visitTotals({
      services: [{ amount: 5_000_000, discount: 0 }],
      payments: [
        { kind: "payment", amount: 50_000_000 },
        { kind: "refund", amount: 45_000_000 },
      ],
    })
    expect(t.paid).toBe(5_000_000)
    expect(t.remaining).toBe(0)
    expect(t.settled).toBe(true)
  })
})

describe("packBreakdown — بدون خطای ممیز شناور", () => {
  it("نسبت کسری باقی‌ماندهٔ صفر می‌دهد، نه ۲٫۲e-16", () => {
    expect(packBreakdown(6, 1.2)).toEqual({ packs: 5, rest: 0 })
  })

  it("باقی‌ماندهٔ کسری گرد و تمیز است", () => {
    expect(packBreakdown(4.9, 1.5)).toEqual({ packs: 3, rest: 0.4 })
  })

  it("موجودی منفی و نسبت کوچک‌تر از یک نتیجه نمی‌دهند", () => {
    expect(packBreakdown(-1, 2)).toBeNull()
    expect(packBreakdown(10, 0.5)).toBeNull()
  })
})

describe("queueOrder", () => {
  it("بیمارِ داخل ویزیت جلوتر از رسیده‌هاست", () => {
    const rows = [
      { status: "arrived" as const, startsAt: "2026-08-10T08:00:00Z" },
      { status: "in_visit" as const, startsAt: "2026-08-10T09:00:00Z" },
      { status: "booked" as const, startsAt: "2026-08-10T07:00:00Z" },
    ]
    expect(queueOrder(rows).map((r) => r.status)).toEqual(["in_visit", "arrived", "booked"])
  })

  it("ترتیب زمانی است نه رشته‌ای — `+03:30` هم درست می‌نشیند", () => {
    const rows = [
      { status: "booked" as const, startsAt: "2026-08-10T12:00:00Z" },
      { status: "booked" as const, startsAt: "2026-08-10T14:00:00+03:30" },
    ]
    expect(queueOrder(rows)[0].startsAt).toBe("2026-08-10T14:00:00+03:30")
  })

  it("آرایهٔ ورودی را دست‌کاری نمی‌کند", () => {
    const rows = [
      { status: "booked" as const, startsAt: "2026-08-10T09:00:00Z" },
      { status: "arrived" as const, startsAt: "2026-08-10T10:00:00Z" },
    ]
    const copy = [...rows]
    queueOrder(rows)
    expect(rows).toEqual(copy)
  })
})

describe("nextInQueue (phase 3)", () => {
  it("finds the next booked patient even though nobody sets arrived", () => {
    const rows = [
      { id: "a", status: "done" as const, startsAt: "2026-09-26T06:00:00Z" },
      { id: "b", status: "booked" as const, startsAt: "2026-09-26T08:00:00Z" },
      { id: "c", status: "confirmed" as const, startsAt: "2026-09-26T07:00:00Z" },
    ]
    expect(nextInQueue(rows)?.id).toBe("c")
  })
  it("still puts an arrived patient first", () => {
    const rows = [
      { id: "b", status: "booked" as const, startsAt: "2026-09-26T07:00:00Z" },
      { id: "a", status: "arrived" as const, startsAt: "2026-09-26T09:00:00Z" },
    ]
    expect(nextInQueue(rows)?.id).toBe("a")
  })
})

describe("visitHref", () => {
  it("carries the appointment's Tehran day", () => {
    // 22:00 UTC is already the next day in Tehran
    expect(visitHref("x", "2026-09-25T22:00:00Z")).toBe("/visit?appointment=x&day=2026-09-26")
  })
})
