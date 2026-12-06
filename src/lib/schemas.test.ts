import { describe, expect, it } from "vitest"
import {
  appointmentCreateSchema,
  appointmentPatchSchema,
  consumableItemPatchSchema,
  lineCreateSchema,
  MARKETING_CONTACT_IMPORT_MAX,
  marketingContactImportSchema,
  patientCreateSchema,
  patientPatchSchema,
  paymentCreateSchema,
  paymentDayPatchSchema,
  providerCreateSchema,
  recallEventCreateSchema,
  recallPatchSchema,
  recallResolveSchema,
  serviceCreateSchema,
  serviceRecordCreateSchema,
} from "./schemas"

describe("recall schemas", () => {
  it("ویرایش برنامه را فقط با اولویت محدود، مسئول یا زمان معتبر می‌پذیرد", () => {
    const assigneeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    expect(recallPatchSchema.safeParse({ priority: "normal" }).success).toBe(true)
    expect(recallPatchSchema.safeParse({ priority: "high", assigneeId }).success).toBe(true)
    expect(
      recallPatchSchema.safeParse({
        priority: "urgent",
        assigneeId,
        nextContactAt: "2026-09-20T09:00:00+03:30",
      }).success,
    ).toBe(true)
    expect(recallPatchSchema.safeParse({ days: 7 }).success).toBe(true)
    expect(recallPatchSchema.safeParse({}).success).toBe(false)
    expect(recallPatchSchema.safeParse({ priority: "low" }).success).toBe(false)
    expect(recallPatchSchema.safeParse({ nextContactAt: "2026-09-20T09:00:00" }).success).toBe(false)
    expect(
      recallPatchSchema.safeParse({ days: 7, nextContactAt: "2026-09-20T09:00:00+03:30" }).success,
    ).toBe(false)
  })

  it("فقط انصراف را از مسیر resolve می‌پذیرد", () => {
    expect(recallResolveSchema.safeParse({ state: "dismissed", resolution: "درخواست مراجع" }).success).toBe(true)
    for (const resolution of [undefined, null, "", "   ", "x".repeat(2001)]) {
      expect(recallResolveSchema.safeParse({ state: "dismissed", resolution }).success).toBe(false)
    }
    expect(recallResolveSchema.safeParse({ state: "booked" }).success).toBe(false)
    expect(recallResolveSchema.safeParse({ status: "called" }).success).toBe(false)
  })

  it("نتیجه و مسئول را برای تماس اجباری می‌کند", () => {
    expect(
      recallEventCreateSchema.safeParse({
        kind: "call",
        outcome: "answered",
        assigneeId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }).success,
    ).toBe(true)
    expect(recallEventCreateSchema.safeParse({ kind: "call" }).success).toBe(false)
    expect(
      recallEventCreateSchema.safeParse({
        kind: "call",
        outcome: "booked",
        assigneeId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }).success,
    ).toBe(false)
  })

  it("زمان بعدی را فقط همراه تماس مجدد می‌پذیرد", () => {
    const assigneeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    expect(
      recallEventCreateSchema.safeParse({ kind: "call", outcome: "callback", assigneeId }).success,
    ).toBe(false)
    expect(
      recallEventCreateSchema.safeParse({
        kind: "call",
        outcome: "callback",
        nextContactAt: "2026-09-13T09:00:00+03:30",
        assigneeId,
      }).success,
    ).toBe(true)
    expect(
      recallEventCreateSchema.safeParse({
        kind: "call",
        outcome: "answered",
        nextContactAt: "2026-09-13T09:00:00+03:30",
        assigneeId,
      }).success,
    ).toBe(false)
  })

  it("اقدام‌های بدون نتیجه را نگه می‌دارد و جزئیات تماس را روی آن‌ها رد می‌کند", () => {
    for (const kind of ["sms", "whatsapp", "result"]) {
      expect(recallEventCreateSchema.safeParse({ kind }).success).toBe(true)
    }
    expect(recallEventCreateSchema.safeParse({ kind: "notified" }).success).toBe(false)
    expect(recallEventCreateSchema.safeParse({ kind: "sms", outcome: "answered" }).success).toBe(false)
    expect(recallEventCreateSchema.safeParse({ kind: "sms", note: "  " }).success).toBe(false)
  })
})

// نسخه/variant باید معتبر باشد — `z.uuid` در zod v4 سخت‌گیر است
const UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

describe("patientCreateSchema", () => {
  it("accepts the minimum body and trims the name", () => {
    // بدون لاین مالک هم معتبر است: مشتری خودِ کلینیک
    const r = patientCreateSchema.safeParse({ name: "  علی  ", source: "walk_in" })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.name).toBe("علی")
  })

  it("accepts an owning line", () => {
    expect(
      patientCreateSchema.safeParse({ name: "علی", source: "referral", originLineId: UUID }).success,
    ).toBe(true)
  })

  it("rejects an empty name and a non-uuid line", () => {
    expect(patientCreateSchema.safeParse({ name: "  ", source: "walk_in" }).success).toBe(false)
    expect(
      patientCreateSchema.safeParse({ name: "علی", source: "walk_in", originLineId: "P1" }).success,
    ).toBe(false)
  })

  it("طریقه آشنایی برای مشتریِ کلینیک اجباری است و پیش‌فرض ندارد", () => {
    // بدون این، «مراجعهٔ حضوری» هیچ‌وقت شمرده نمی‌شد و ترکیب منبع دروغ می‌گفت
    expect(patientCreateSchema.safeParse({ name: "علی" }).success).toBe(false)
    expect(patientCreateSchema.safeParse({ name: "علی", source: "" }).success).toBe(false)
    expect(patientCreateSchema.safeParse({ name: "علی", source: "tv" }).success).toBe(false)
  })

  it("مشتریِ لاینِ مالک طریقه آشنایی نمی‌خواهد", () => {
    // از بازاریابیِ کلینیک نیامده، پس نه پرسیده می‌شود نه در قیف می‌آید
    expect(patientCreateSchema.safeParse({ name: "علی", originLineId: UUID }).success).toBe(true)
    // ولی اگر آمد باید معتبر باشد
    expect(
      patientCreateSchema.safeParse({ name: "علی", originLineId: UUID, source: "tv" }).success,
    ).toBe(false)
  })

  it("پروندهٔ نیمه‌باز فقط نام و موبایل معتبر می‌خواهد (LAZ-36)", () => {
    expect(
      patientCreateSchema.safeParse({
        name: "سارا",
        phone: "09121112233",
        fileStatus: "partial",
      }).success,
    ).toBe(true)
    expect(
      patientCreateSchema.safeParse({ name: "سارا", fileStatus: "partial" }).success,
    ).toBe(false)
    expect(
      patientCreateSchema.safeParse({
        name: "سارا",
        phone: "02112345678",
        fileStatus: "partial",
      }).success,
    ).toBe(false)
  })

  it("ساخت کامل و تکمیل پرونده یک منبع اجباری دارند (source کلینیک)", () => {
    // completePatientFieldIssues via create schema
    expect(patientCreateSchema.safeParse({ name: "سارا" }).success).toBe(false)
    expect(patientCreateSchema.safeParse({ name: "سارا", source: "walk_in" }).success).toBe(true)
    expect(patientPatchSchema.safeParse({ fileStatus: "complete", source: "walk_in" }).success).toBe(
      true,
    )
  })
})

describe("patientPatchSchema", () => {
  it("needs at least one field", () => {
    expect(patientPatchSchema.safeParse({}).success).toBe(false)
    expect(patientPatchSchema.safeParse({ name: "رضا" }).success).toBe(true)
  })

  it("allows clearing the phone but not blanking it", () => {
    expect(patientPatchSchema.safeParse({ phone: null }).success).toBe(true)
    expect(patientPatchSchema.safeParse({ phone: "  " }).success).toBe(false)
  })

  it("فقط گذار به complete را برای وضعیت پرونده می‌پذیرد", () => {
    expect(patientPatchSchema.safeParse({ fileStatus: "complete" }).success).toBe(true)
    expect(patientPatchSchema.safeParse({ fileStatus: "partial" }).success).toBe(false)
  })

  /**
   * انتقال مالکیت (۲۰۲۶-۰۸-۱۷). `null` عمداً مجاز است — یعنی برگرداندن پرونده
   * به استخر مشترک. گاردِ «فقط مدیریت» در مسیر است، نه اینجا.
   */
  it("takes an owner line or null, but not a non-uuid", () => {
    expect(
      patientPatchSchema.safeParse({ originLineId: "0f4a2b1c-8d3e-4f5a-9b6c-7d8e9f0a1b2c" }).success,
    ).toBe(true)
    expect(patientPatchSchema.safeParse({ originLineId: null }).success).toBe(true)
    expect(patientPatchSchema.safeParse({ originLineId: "laser" }).success).toBe(false)
  })
})

describe("providerCreateSchema", () => {
  it("accepts a provider without a line", () => {
    expect(providerCreateSchema.safeParse({ name: "دکتر الف", type: "doctor" }).success).toBe(true)
  })

  it("rejects an empty type", () => {
    expect(providerCreateSchema.safeParse({ name: "دکتر الف", type: "" }).success).toBe(false)
  })
})

describe("serviceCreateSchema", () => {
  const base = { lineId: UUID, name: "لیزر", pricingModel: "per_session", defaultPrice: 500_000 }

  it("accepts a valid catalog entry", () => {
    expect(serviceCreateSchema.safeParse(base).success).toBe(true)
  })

  it("rejects an unknown pricing model and a negative price", () => {
    expect(serviceCreateSchema.safeParse({ ...base, pricingModel: "hourly" }).success).toBe(false)
    expect(serviceCreateSchema.safeParse({ ...base, defaultPrice: -1 }).success).toBe(false)
  })

  it("rejects a fractional rial amount", () => {
    expect(serviceCreateSchema.safeParse({ ...base, defaultPrice: 1500.5 }).success).toBe(false)
  })
})

describe("serviceRecordCreateSchema", () => {
  const base = {
    patientId: UUID,
    serviceId: UUID,
    providerId: UUID,
    lineId: UUID,
    performedAt: "2026-08-08T10:00:00.000Z",
    amount: 1_000_000,
  }

  it("defaults paidAmount to zero; discount parts optional (LAZ-67)", () => {
    const r = serviceRecordCreateSchema.safeParse(base)
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.paidAmount).toBe(0)
      expect(r.data.discount).toBeUndefined()
      expect(r.data.discountShared).toBeUndefined()
      expect(r.data.discountClinic).toBeUndefined()
    }
  })

  it("accepts dual discount fields", () => {
    const r = serviceRecordCreateSchema.safeParse({
      ...base,
      discountShared: 100_000,
      discountClinic: 200_000,
    })
    expect(r.success).toBe(true)
  })

  it("accepts optional overPriceExplanation (LAZ-86)", () => {
    const r = serviceRecordCreateSchema.safeParse({
      ...base,
      amount: 2_000_000_000,
      overPriceExplanation: "توضیح کافی برای مبلغ بالاتر از کاتالوگ",
    })
    expect(r.success).toBe(true)
  })

  it("accepts a local offset, rejects a date without a time", () => {
    expect(
      serviceRecordCreateSchema.safeParse({ ...base, performedAt: "2026-08-08T13:30:00+03:30" })
        .success,
    ).toBe(true)
    expect(serviceRecordCreateSchema.safeParse({ ...base, performedAt: "2026-08-08" }).success).toBe(
      false,
    )
  })

  it("rejects negative money", () => {
    expect(serviceRecordCreateSchema.safeParse({ ...base, discount: -1 }).success).toBe(false)
  })
})

// مرز اعتبارسنجی جلسهٔ دوره — تنها چیزی که «مبلغ را سرور تعیین می‌کند» را نگه می‌دارد
describe("serviceRecordCreateSchema — جلسهٔ دوره", () => {
  const base = {
    patientId: UUID,
    serviceId: UUID,
    providerId: UUID,
    lineId: UUID,
    performedAt: "2026-08-08T10:00:00+03:30",
  }

  it("مبلغ بدون دوره اجباری است", () => {
    expect(serviceRecordCreateSchema.safeParse(base).success).toBe(false)
    expect(serviceRecordCreateSchema.safeParse({ ...base, amount: 1000 }).success).toBe(true)
  })

  it("مبلغ همراه دوره رد می‌شود", () => {
    const r = serviceRecordCreateSchema.safeParse({ ...base, patientPackageId: UUID, amount: 1000 })
    expect(r.success).toBe(false)
  })

  it("دوره بدون مبلغ پذیرفته می‌شود", () => {
    expect(serviceRecordCreateSchema.safeParse({ ...base, patientPackageId: UUID }).success).toBe(true)
  })

  it("تخفیف یا پرداختی همراه دوره رد می‌شود", () => {
    expect(
      serviceRecordCreateSchema.safeParse({ ...base, patientPackageId: UUID, discount: 500 }).success,
    ).toBe(false)
    expect(
      serviceRecordCreateSchema.safeParse({ ...base, patientPackageId: UUID, paidAmount: 500 }).success,
    ).toBe(false)
  })
})

describe("consumableItemPatchSchema — ورود کالا", () => {
  it("مقدار ورود به‌تنهایی پذیرفته می‌شود", () => {
    expect(consumableItemPatchSchema.safeParse({ stockDelta: 6 }).success).toBe(true)
  })

  it("موجودی مطلق به‌تنهایی پذیرفته می‌شود", () => {
    expect(consumableItemPatchSchema.safeParse({ stock: 6 }).success).toBe(true)
  })

  it("موجودی و مقدار ورود با هم رد می‌شوند — دو منبع حقیقت برای یک ستون", () => {
    expect(consumableItemPatchSchema.safeParse({ stock: 1, stockDelta: 1 }).success).toBe(false)
  })

  it("ورود منفی رد می‌شود", () => {
    expect(consumableItemPatchSchema.safeParse({ stockDelta: -1 }).success).toBe(false)
  })

  it("ورود صفر رد می‌شود — وگرنه یک UPDATE بی‌اثر با پیام موفقیت می‌داد", () => {
    expect(consumableItemPatchSchema.safeParse({ stockDelta: 0 }).success).toBe(false)
  })
})

describe("consumableItemPatchSchema — بایگانی (v1.69)", () => {
  it("archived به‌تنهایی پذیرفته می‌شود", () => {
    expect(consumableItemPatchSchema.safeParse({ archived: true }).success).toBe(true)
    expect(consumableItemPatchSchema.safeParse({ archived: false }).success).toBe(true)
  })

  it("archived و مقدار ورود با هم رد می‌شوند", () => {
    expect(consumableItemPatchSchema.safeParse({ archived: true, stockDelta: 1 }).success).toBe(false)
  })
})

/**
 * چک و نسیه (۲۰۲۶-۰۸-۱۷) — آینهٔ قیدِ `payments_due_date_matches_method` در
 * دیتابیس. چکِ بی‌سررسید پیگیری‌ناپذیر است و «نقدیِ سررسیددار» بی‌معنی.
 */
describe("paymentCreateSchema", () => {
  const pay = (over: Record<string, unknown>) =>
    paymentCreateSchema.safeParse({ appointmentId: UUID, kind: "payment", amount: 1000, ...over })

  it("cheque and credit need a due date", () => {
    expect(pay({ method: "cheque" }).success).toBe(false)
    expect(pay({ method: "credit" }).success).toBe(false)
    expect(pay({ method: "cheque", dueDate: "2026-09-01" }).success).toBe(true)
    expect(pay({ method: "credit", dueDate: "2026-09-01" }).success).toBe(true)
  })

  it("the immediate methods must not carry one", () => {
    expect(pay({ method: "cash" }).success).toBe(true)
    expect(pay({ method: "pos" }).success).toBe(true)
    expect(pay({ method: "cash", dueDate: "2026-09-01" }).success).toBe(false)
  })

  it("a cheque number is optional", () => {
    expect(pay({ method: "cheque", dueDate: "2026-09-01", reference: "۱۲۳۴۵" }).success).toBe(true)
    expect(pay({ method: "cheque", dueDate: "2026-09-01", reference: "   " }).success).toBe(false)
  })
})

/** اصلاح دستی کد پرونده — فقط مدیریت، گاردِ نقش در مسیر است نه اینجا */
describe("patientPatchSchema — کد پرونده", () => {
  it("takes a well-formed code", () => {
    expect(patientPatchSchema.safeParse({ code: "C3010" }).success).toBe(true)
    expect(patientPatchSchema.safeParse({ code: "FT2996" }).success).toBe(true)
  })

  it("rejects the shapes nextPatientCode would never produce", () => {
    expect(patientPatchSchema.safeParse({ code: "ft2996" }).success).toBe(false)
    expect(patientPatchSchema.safeParse({ code: "2996" }).success).toBe(false)
    expect(patientPatchSchema.safeParse({ code: "FT" }).success).toBe(false)
    expect(patientPatchSchema.safeParse({ code: "" }).success).toBe(false)
  })
})

/**
 * ساخت لاین (۲۰۲۶-۰۸-۱۸). حرف کد پیشوند کد پروندهٔ بیماران آن لاین می‌شود، پس
 * دقیقاً یک حرف لاتین است — نه فارسی، نه چندحرفی، نه رقم.
 */
describe("lineCreateSchema", () => {
  it("takes one latin letter and upper-cases it", () => {
    const r = lineCreateSchema.safeParse({ code: "l", name: "لیزر" })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.code).toBe("L")
  })

  it("rejects anything that would break a patient code", () => {
    expect(lineCreateSchema.safeParse({ code: "LL", name: "لیزر" }).success).toBe(false)
    expect(lineCreateSchema.safeParse({ code: "1", name: "لیزر" }).success).toBe(false)
    expect(lineCreateSchema.safeParse({ code: "ل", name: "لیزر" }).success).toBe(false)
    expect(lineCreateSchema.safeParse({ code: "", name: "لیزر" }).success).toBe(false)
  })

  it("needs a name, and owning clients is optional", () => {
    expect(lineCreateSchema.safeParse({ code: "L", name: "  " }).success).toBe(false)
    expect(lineCreateSchema.safeParse({ code: "L", name: "لیزر", ownsClients: true }).success).toBe(true)
  })
})

describe("marketingContactImportSchema", () => {
  const row = { mobile: "09121112233", fullName: "زهرا کریمی", gender: "male", ageBand: "۱۸-۳۵", zone: "شمال", region: "/نمونه/کوچه" }

  it("شمارهٔ نانرمال را به شکل ذخیره‌شدنی می‌برد", () => {
    const parsed = marketingContactImportSchema.parse({ rows: [{ ...row, mobile: "+98 912-111-2233" }] })
    expect(parsed.rows[0].mobile).toBe("09121112233")
  })

  // لایهٔ دومِ قرارداد بانک مخاطبان، این بار روی سیم: ستون ممنوع باید `400`
  // بگیرد نه اینکه بی‌صدا دور ریخته شود
  it("ستون ممنوع را رد می‌کند", () => {
    for (const banned of ["nationalCode", "cardNo", "accountNumber", "address", "fatherName", "birthDate", "idNumber"]) {
      expect(marketingContactImportSchema.safeParse({ rows: [{ ...row, [banned]: "x" }] }).success).toBe(false)
    }
  })

  it("شمارهٔ نامعتبر و دستهٔ بزرگ‌تر از سقف را رد می‌کند", () => {
    expect(marketingContactImportSchema.safeParse({ rows: [{ ...row, mobile: "12345" }] }).success).toBe(false)
    expect(marketingContactImportSchema.safeParse({ rows: Array(MARKETING_CONTACT_IMPORT_MAX + 1).fill(row) }).success).toBe(false)
  })
})

describe("appointment note", () => {
  const base = {
    patientId: "00000000-0000-4000-8000-000000000001",
    providerId: "00000000-0000-4000-8000-000000000002",
    startsAt: "2026-10-10T08:30:00Z",
    endsAt: "2026-10-10T09:00:00Z",
  }
  it("books with a required note and no service at all", () => {
    const parsed = appointmentCreateSchema.parse({ ...base, note: "  مشاوره  ", serviceId: base.providerId })
    expect(parsed.note).toBe("مشاوره")
    expect("serviceId" in parsed).toBe(false)
    expect(appointmentCreateSchema.safeParse({ ...base, note: "   " }).success).toBe(false)
    expect(appointmentCreateSchema.safeParse(base).success).toBe(false)
    expect(appointmentCreateSchema.safeParse({ ...base, providerId: undefined, note: "x" }).success).toBe(false)
  })
  it("rejects an oversized note", () => {
    expect(appointmentCreateSchema.safeParse({ ...base, note: "x".repeat(501) }).success).toBe(false)
  })
  it("allows optional note for own-line client and rejects prepaid on that path", () => {
    expect(appointmentCreateSchema.safeParse({ ...base, ownLineClient: true }).success).toBe(true)
    expect(appointmentCreateSchema.safeParse({ ...base, ownLineClient: true, note: "  " }).success).toBe(true)
    const withNote = appointmentCreateSchema.parse({
      ...base,
      ownLineClient: true,
      note: "  یادداشت  ",
    })
    expect(withNote.note).toBe("یادداشت")
    expect(withNote.ownLineClient).toBe(true)
    expect(
      appointmentCreateSchema.safeParse({
        ...base,
        ownLineClient: true,
        prepaidAmount: 1000,
      }).success,
    ).toBe(false)
  })
})

describe("appointmentPatchSchema ownLineClient", () => {
  it("accepts toggling ownLineClient and rejects prepaid with the flag on", () => {
    expect(appointmentPatchSchema.safeParse({ ownLineClient: true }).success).toBe(true)
    expect(appointmentPatchSchema.safeParse({ ownLineClient: false }).success).toBe(true)
    expect(
      appointmentPatchSchema.safeParse({ ownLineClient: true, prepaidAmount: 1000 }).success,
    ).toBe(false)
  })

  it("allows lower/raise prepaidAmount without depositMethod (route reuses hold method)", () => {
    expect(appointmentPatchSchema.safeParse({ prepaidAmount: 3_000_000 }).success).toBe(true)
  })
})

describe("payment without appointment", () => {
  const patientId = "00000000-0000-4000-8000-000000000001"
  it("accepts a patient-only payment and rejects mixing targets or non-payment kinds", () => {
    expect(paymentCreateSchema.safeParse({ patientId, method: "pos", amount: 1000 }).success).toBe(true)
    expect(
      paymentCreateSchema.safeParse({ patientId, appointmentId: patientId, method: "pos", amount: 1000 }).success,
    ).toBe(false)
    expect(paymentCreateSchema.safeParse({ patientId, kind: "discount", amount: 1000 }).success).toBe(false)
  })
  it("moves a payment only to a real date", () => {
    expect(paymentDayPatchSchema.safeParse({ cashDay: "2026-10-04" }).success).toBe(true)
    expect(paymentDayPatchSchema.safeParse({ cashDay: "1405/07/12" }).success).toBe(false)
  })
})
