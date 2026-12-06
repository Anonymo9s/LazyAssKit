import { describe, expect, it } from "vitest"

import { changeLines, describeAudit, formatValue, sentenceOf } from "./audit-text"

/**
 * آزمون پذیرش مالک (۲۰۲۶-۰۸-۱۷): «جوری بنویس که هر کسی بفهمد.»
 * هر جمله‌ای که یکی از این‌ها را داشته باشد رد است — همان چیزی که ستون قدیمی
 * پر از آن بود.
 */
const FORBIDDEN: readonly [RegExp, string][] = [
  [/[0-9a-f]{8}-[0-9a-f]{4}/i, "شناسهٔ خام"],
  [/[{}[\]]/, "آکولاد یا براکت"],
  [/→|->/, "فلش"],
  [/[A-Za-z]{3,}/, "واژهٔ لاتین"],
]

/** سرنام‌های جاافتاده استثنا هستند — «توکن API» فارسیِ درست است، نه واژهٔ خام */
const ACRONYMS = /\b(API|CSV|SMS|URL)\b/g

function assertReadable(text: string) {
  const stripped = text.replace(ACRONYMS, "")
  for (const [pattern, why] of FORBIDDEN) {
    expect(pattern.test(stripped), `«${text}» ${why} دارد`).toBe(false)
  }
}

describe("جملهٔ رخداد", () => {
  it("ورود را با فعل فارسی می‌گوید", () => {
    expect(sentenceOf("login", "user", null)).toBe("وارد سامانه شد.")
  })

  it("نام چیزها را می‌آورد ولی نام آدم‌ها را نه", () => {
    expect(sentenceOf("create", "consumable_item", { name: "ویال شاهد" })).toContain("«ویال شاهد»")
    // `redactPii` نام آدم را عمداً بیرون گذاشته؛ جمله نباید دورش بزند
    expect(sentenceOf("create", "patient", { name: "[حذف‌شده]", code: "C3043" })).toContain("C3043")
  })

  it("کنش ناشناخته را هم به فارسی می‌گوید، نه رشتهٔ خام", () => {
    expect(sentenceOf("someday_action", "payment", null)).toContain("پرداخت")
  })

  it("over_price را فارسی می‌گوید (LAZ-86)", () => {
    const s = sentenceOf("over_price", "service_record", {
      catalogAmount: 100_000_000,
      enteredAmount: 2_000_000_000,
      reason: "اشتباه تایپی نبود",
    })
    expect(s).toContain("کاتالوگ")
    assertReadable(s)
  })
})

describe("قالب‌بندی مقدار", () => {
  it("پول را کامل با واحد می‌دهد", () => {
    expect(formatValue("amount", 1_200_000)).toContain("ریال")
  })

  it("مقدار شمارشی را ترجمه می‌کند", () => {
    expect(formatValue("status", "booked")).toBe("رزرو")
    expect(formatValue("method", "cash")).toBe("نقدی")
    expect(formatValue("outcome", "callback")).toBe("تماس مجدد")
    expect(formatValue("priority", "urgent")).toBe("فوری")
  })

  it("درست و نادرست را با کلمه می‌گوید", () => {
    expect(formatValue("active", true)).toBe("بله")
    expect(formatValue("active", false)).toBe("خیر")
  })

  it("علتِ ردِ توکن را از رشتهٔ فنی بیرون می‌کشد", () => {
    expect(formatValue("reason", "scope_disabled:reports_ro")).toBe("گزارش‌های فقط‌خواندنی")
  })
})

describe("سطرهای تغییر", () => {
  it("«از … به …» با کلمه می‌نویسد، نه فلش", () => {
    const lines = changeLines({ status: ["booked", "done"] })
    expect(lines).toEqual(["وضعیت از رزرو به انجام‌شده تغییر کرد."])
  })

  it("تغییر اولویت پیگیری را خوانا نشان می‌دهد", () => {
    expect(changeLines({ priority: ["normal", "high"] })).toEqual([
      "اولویت از عادی به مهم تغییر کرد.",
    ])
  })

  it("شناسه و شیء را در جمله نمی‌آورد", () => {
    const lines = changeLines({
      serviceId: "afdc0084-499e-a094-91f286a597e1",
      custom: {},
      amount: 7_000_000,
    })
    expect(lines).toHaveLength(1)
    assertReadable(lines[0])
  })
})

describe("پیامد", () => {
  it("حذف رکورد خدمت اثرش روی درآمد را می‌گوید", () => {
    const { consequence } = describeAudit({
      action: "delete",
      entity: "service_record",
      diff: { amount: 7_000_000 },
    })
    expect(consequence).toContain("از گزارش درآمد کم شد")
  })

  it("برداشت انبوه تعداد ردیف را می‌گوید", () => {
    const { consequence } = describeAudit({
      action: "bulk_read",
      entity: "patient",
      diff: { page: 1, total: 2006, pageSize: 100, filtered: false },
    })
    expect(consequence).toContain("ردیف یک‌جا از سامانه بیرون رفت")
  })
})

describe("هیچ جمله‌ای فنی نماند", () => {
  // نمونه‌های واقعی از `audit_logs` همین پایگاه داده
  const rows = [
    { action: "login", entity: "user", diff: null },
    { action: "create", entity: "appointment", diff: { status: "booked", serviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" } },
    { action: "create", entity: "payment", diff: { amount: 1_000_000, method: "cash", note: "[حذف‌شده]" } },
    { action: "delete", entity: "service_record", diff: { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", amount: 7_000_000 } },
    { action: "delete", entity: "contract", diff: { rate: 25, ruleType: "profit_split_after_cost" } },
    { action: "bulk_read", entity: "patient", diff: { page: 1, total: 2006, pageSize: 100, filtered: false } },
    { action: "api_token_denied", entity: "api_token", diff: { reason: "scope_disabled:reports_ro" } },
    { action: "convert", entity: "lead", diff: { convertedPatientId: "99999999-9999-4999-8999-999999999999" } },
    { action: "bulk_recode", entity: "patient", diff: { after: { code: "C3008" }, before: { code: "FT3008" } } },
    { action: "deactivate", entity: "user", diff: { name: "[حذف‌شده]", role: "management" } },
    { action: "create", entity: "settlement", diff: { period: "1405-04" } },
    { action: "activate", entity: "api_token", diff: { active: true } },
  ]

  for (const row of rows) {
    it(`${row.action} روی ${row.entity}`, () => {
      const story = describeAudit(row)
      assertReadable(story.sentence)
      for (const line of story.changes) assertReadable(line)
      if (story.consequence) assertReadable(story.consequence)
    })
  }
})
