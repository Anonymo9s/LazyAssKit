import { describe, expect, it } from "vitest"
import { toMobile } from "./digits"
import { cacOf, LEAD_NO_NAME, narrowLeadForLine, parseLeadLines, roiOf } from "./marketing"
import {
  campaignPatchSchema,
  leadBulkSchema,
  leadConvertSchema,
  leadCreateSchema,
  leadPatchSchema,
} from "./schemas"

const UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

// دام اصلی این صفحه: مخرجِ صفر. عددِ بی‌معنی بدتر از نبودِ عدد است، پس هر دو
// نسبت در آن حالت `null` می‌دهند و رابط جمله می‌نویسد.
describe("cacOf / roiOf", () => {
  it("returns null when there is nothing to divide by", () => {
    expect(cacOf(1_000, 0)).toBeNull()
    expect(roiOf(5_000, 0)).toBeNull()
  })

  it("keeps a free acquisition meaningful — zero cost is a number, not a gap", () => {
    expect(cacOf(0, 4)).toBe(0)
  })

  it("computes the ordinary case", () => {
    expect(cacOf(120, 4)).toBe(30)
    expect(roiOf(300, 100)).toBe(2)
    // ضرر باید منفی بماند، نه صفر
    expect(roiOf(40, 100)).toBeCloseTo(-0.6)
  })
})

// این تابع تنها جایی است که «لیستِ چسبانده‌شده» به ردیف تبدیل می‌شود. اگر
// بشکند، فروش شماره‌های غلط وارد می‌کند و منشی به آدم‌های اشتباه زنگ می‌زند.
describe("toMobile", () => {
  it("accepts every shape a phone gets typed in", () => {
    for (const input of [
      "09121112233",
      "0912 111 2233",
      "0912-111-2233",
      "+989121112233",
      "00989121112233",
      "989121112233",
      "9121112233",
      "۰۹۱۲۱۱۱۲۲۳۳",
    ]) {
      expect(toMobile(input), input).toBe("09121112233")
    }
  })

  it("refuses anything that is not an Iranian mobile", () => {
    // ثابت، کوتاه، بلند، و رشتهٔ بی‌رقم — همه باید رد شوند، وگرنه منشی
    // وقتش را روی شماره‌ای می‌سوزاند که اصلاً زنگ نمی‌خورد
    for (const input of ["02188776655", "0912111", "091211122334", "بدون شماره", ""]) {
      expect(toMobile(input), input).toBeNull()
    }
  })
})

describe("parseLeadLines", () => {
  it("reads name-and-phone in every separator the owner might paste", () => {
    const { rows } = parseLeadLines(
      ["علی رضایی, 09121112233", "سارا\t09121112244", "09121112255 نگین احمدی"].join("\n"),
    )
    expect(rows).toEqual([
      { name: "علی رضایی", phone: "09121112233" },
      { name: "سارا", phone: "09121112244" },
      { name: "نگین احمدی", phone: "09121112255" },
    ])
  })

  it("joins split digit groups — «0912 111 2233» is one phone, not three tokens", () => {
    expect(parseLeadLines("مریم 0912 111 2233").rows).toEqual([
      { name: "مریم", phone: "09121112233" },
    ])
  })

  it("names a phone-only line rather than leaving it blank", () => {
    // `name` در پایگاه داده `NOT NULL` است و لیستِ خامِ کمپین اغلب فقط شماره است
    expect(parseLeadLines("09121112233").rows).toEqual([
      { name: LEAD_NO_NAME, phone: "09121112233" },
    ])
  })

  // هر سه شکل قبلاً **کل** خط را باطل می‌کردند، چون تکه‌های رقمیِ دور از هم
  // به هم چسبانده می‌شدند (یافتهٔ بازبینی، `v1.24`)
  it("survives the shapes a real Excel paste has", () => {
    // شمارهٔ ردیفِ فهرست نباید بچسبد به نام
    expect(parseLeadLines("۱- علی رضایی 09121112233").rows).toEqual([
      { name: "علی رضایی", phone: "09121112233" },
    ])
    expect(parseLeadLines("2. مریم 09121112266").rows[0]!.name).toBe("مریم")
    // ستون کد ملی کنار شماره
    expect(parseLeadLines("احمد 0912 111 2233 کدملی 0079876543").rows).toEqual([
      { name: "احمد کدملی 0079876543", phone: "09121112233" },
    ])
    // دو شماره در یک خط — اولی برنده
    expect(parseLeadLines("رضا 09121112277 09351112288").rows[0]!.phone).toBe("09121112277")
    // خط تیره به‌جای فاصله، و خط تیره **داخل** شماره
    expect(parseLeadLines("علی رضایی-09121112233").rows[0]!.phone).toBe("09121112233")
    expect(parseLeadLines("سارا 0912-111-2244").rows).toEqual([
      { name: "سارا", phone: "09121112244" },
    ])
  })

  it("reports the unreadable lines instead of dropping them silently", () => {
    const { rows, invalid } = parseLeadLines("علی 09121112233\nقاسم بی‌شماره\n\n  \n02188776655")
    expect(rows).toHaveLength(1)
    expect(invalid).toEqual(["قاسم بی‌شماره", "02188776655"])
  })
})

describe("leadBulkSchema", () => {
  // دامِ واقعی: کمکیِ مشترکِ `nonEmpty` سقفِ ۲۰۰۰ نویسه دارد **با پیامِ
  // «خالی است»**، پس لیستِ پانصدتایی «فهرست خالی است» می‌گرفت
  it("accepts a real 500-number paste, not just a short one", () => {
    const text = Array.from({ length: 500 }, (_, i) => `0912555${String(i).padStart(4, "0")}`).join("\n")
    expect(text.length).toBeGreaterThan(2_000)
    expect(leadBulkSchema.safeParse({ text, source: "phone" }).success).toBe(true)
  })

  it("requires a source — بدون آن ترکیبِ منبعِ داشبورد دروغ می‌شود", () => {
    expect(leadBulkSchema.safeParse({ text: "09121112233" }).success).toBe(false)
    expect(leadBulkSchema.safeParse({ text: "09121112233", source: "sms" }).success).toBe(false)
    expect(leadBulkSchema.safeParse({ text: "09121112233", source: "instagram" }).success).toBe(true)
  })
})

describe("leadPatchSchema", () => {
  it("refuses `won` — تنها راهش مسیر تبدیل است", () => {
    expect(leadPatchSchema.safeParse({ status: "won" }).success).toBe(false)
  })

  it("refuses `lost` without a reason", () => {
    expect(leadPatchSchema.safeParse({ status: "lost" }).success).toBe(false)
    expect(leadPatchSchema.safeParse({ status: "lost", lostReason: "گران بود" }).success).toBe(true)
  })

  it("needs at least one field", () => {
    expect(leadPatchSchema.safeParse({}).success).toBe(false)
  })
})

describe("leadConvertSchema", () => {
  it("accepts an empty body — بیمار تازه بدون مالک", () => {
    expect(leadConvertSchema.safeParse({}).success).toBe(true)
  })

  it("refuses mixing an existing patient with new-file fields", () => {
    expect(leadConvertSchema.safeParse({ patientId: UUID, originLineId: UUID }).success).toBe(false)
  })
})

describe("campaignPatchSchema", () => {
  it("refuses a reversed range when both ends arrive together", () => {
    const r = campaignPatchSchema.safeParse({
      startsAt: "2026-08-10T00:00:00Z",
      endsAt: "2026-08-01T00:00:00Z",
    })
    expect(r.success).toBe(false)
  })
})

// نقشِ `line` این مسیر را فقط برای معرفی دارد. اگر این صافی برداشته شود، یک
// تکنسین می‌تواند سرنخ را به نامِ خودش بزند و منبعش را «کمپین» جا بزند — یعنی
// هم کارتِ «عملکرد پرسنل فروش» و هم `CAC` کمپین خراب می‌شود.
describe("narrowLeadForLine", () => {
  const hostile = {
    name: "مراجع",
    phone: "09120000000",
    serviceId: UUID,
    lineId: UUID,
    note: "برای لیزر وقت می‌خواهد",
    source: "instagram" as const,
    campaignId: UUID,
    ownerUserId: UUID,
    nextFollowUpAt: "2026-09-01T06:00:00.000Z",
  }

  it("keeps only what a technician actually knows", () => {
    const out = narrowLeadForLine(hostile)
    expect(out.name).toBe("مراجع")
    expect(out.phone).toBe("09120000000")
    expect(out.note).toBe("برای لیزر وقت می‌خواهد")
    // لاین و خدمتِ مقصد می‌مانند: منشی باید بداند معرفی برای کدام لاین است
    expect(out.lineId).toBe(UUID)
    expect(out.serviceId).toBe(UUID)
  })

  it("forces the marketing-owned fields no matter what was sent", () => {
    const out = narrowLeadForLine(hostile)
    expect(out.source).toBe("referral")
    expect(out.campaignId).toBeNull()
    expect(out.nextFollowUpAt).toBeNull()
  })

  it("returns ownerUserId as an explicit null, not undefined", () => {
    // مسیر `undefined` را «مالِ خودم» می‌خواند؛ اگر این `null` نباشد تکنسین
    // صاحبِ سرنخ می‌شود و در گزارش فروش می‌نشیند
    const out = narrowLeadForLine(hostile)
    expect(out.ownerUserId).toBeNull()
    expect("ownerUserId" in out).toBe(true)
  })

  // لنگرِ جامعیت: `narrowLeadForLine` فهرستِ دستیِ کلیدهاست و هیچ‌چیز آن را به
  // `leadCreateSchema` گره نمی‌زند. فیلدِ تازه‌ای که فردا به `schema` اضافه شود
  // بی‌صدا از صافی بیرون می‌ماند — یعنی همان `mass-assignment` که این تابع
  // برای بستنش نوشته شد. این تست همان روز صدا می‌کند.
  it("covers every field leadCreateSchema accepts", () => {
    expect(Object.keys(narrowLeadForLine(hostile)).sort()).toEqual(
      Object.keys(leadCreateSchema.shape).sort(),
    )
  })

  it("refuses a referral with no phone — nobody could call it back", () => {
    expect(() => narrowLeadForLine({ ...hostile, phone: undefined })).toThrow()
    expect(() => narrowLeadForLine({ ...hostile, phone: "   " })).toThrow()
  })
})
