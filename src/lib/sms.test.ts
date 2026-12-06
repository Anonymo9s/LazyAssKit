import { afterEach, describe, expect, it, vi } from "vitest"
import {
  inboundDedupKey,
  matchesCtaCode,
  recallBody,
  reminderBody,
  sendSms,
  sendSmsBulk,
  SMS_ALLOWLIST_BLOCKED,
  SMS_SEND_DISABLED_ERROR,
  smsConfigured,
  smsSegments,
  smsSendEnabled,
} from "@/lib/sms"

const KEYS = [
  "SMS_PROVIDER",
  "SMS_API_KEY",
  "SMS_SENDER",
  "SMS_SEND_ENABLED",
  "SMS_TEST_ALLOWLIST",
  "SSMSS_DARGAH",
] as const

function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) {
    if (values[k] === undefined) delete process.env[k]
    else process.env[k] = values[k]
  }
}

afterEach(() => {
  setEnv({})
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("smsConfigured", () => {
  it("بدون کلید هیچ سرویس‌دهنده‌ای پیکربندی‌شده نیست", () => {
    expect(smsConfigured()).toBe(false)
    setEnv({ SMS_PROVIDER: "kavenegar" })
    expect(smsConfigured()).toBe(false)
    setEnv({ SMS_PROVIDER: "ssmss", SMS_SENDER: "3000100" })
    expect(smsConfigured()).toBe(false)
  })

  it("سرویس‌دهندهٔ ناشناس و smsir بازنشسته رد می‌شوند، حتی با کلید و خط", () => {
    setEnv({ SMS_PROVIDER: "sms.ir", SMS_API_KEY: "k", SMS_SENDER: "9000" })
    expect(smsConfigured()).toBe(false)
    setEnv({ SMS_PROVIDER: "smsir", SMS_API_KEY: "k", SMS_SENDER: "90000001" })
    expect(smsConfigured()).toBe(false)
    setEnv({ SMS_PROVIDER: "", SMS_API_KEY: "k", SMS_SENDER: "9000" })
    expect(smsConfigured()).toBe(false)
  })

  /**
   * بعضی کلیدهای کاوه‌نگار با `sender` صریح `427` می‌گیرند و **باید** بی‌خط
   * بروند تا خط پیش‌فرضِ حساب به کار برود. ssmss همیشه خط می‌خواهد.
   */
  it("خط برای ssmss اجباری است و برای kavenegar نه", () => {
    setEnv({ SMS_PROVIDER: "ssmss", SMS_API_KEY: "k" })
    expect(smsConfigured()).toBe(false)
    setEnv({ SMS_PROVIDER: "ssmss", SMS_API_KEY: "k", SMS_SENDER: "3000100" })
    expect(smsConfigured()).toBe(true)

    setEnv({ SMS_PROVIDER: "kavenegar", SMS_API_KEY: "k" })
    expect(smsConfigured()).toBe(true)
    setEnv({ SMS_PROVIDER: "kavenegar", SMS_API_KEY: "k", SMS_SENDER: "100000001" })
    expect(smsConfigured()).toBe(true)
  })
})

describe("SMS_SEND_ENABLED", () => {
  it("unset/false blocks send for every provider without HTTP", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    for (const provider of ["kavenegar", "ssmss"] as const) {
      setEnv({
        SMS_PROVIDER: provider,
        SMS_API_KEY: "k",
        SMS_SENDER: "3000100",
      })
      expect(smsConfigured()).toBe(true)
      expect(smsSendEnabled()).toBe(false)
      await expect(sendSms("09120000510", "hi")).resolves.toEqual({
        ok: false,
        error: SMS_SEND_DISABLED_ERROR,
      })
      await expect(sendSmsBulk(["09120000510"], "hi")).resolves.toEqual({
        ok: false,
        error: SMS_SEND_DISABLED_ERROR,
      })
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("exact true is required — '1' and 'TRUE' still block", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "k",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "1",
    })
    await expect(sendSms("09120000510", "hi")).resolves.toMatchObject({ ok: false })
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "k",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "TRUE",
    })
    await expect(sendSms("09120000510", "hi")).resolves.toMatchObject({ ok: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("SMS hard allowlist (fail-closed)", () => {
  it("blocks non-allowlisted recipients even when SMS_TEST_ALLOWLIST is unset", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "k",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "true",
    })

    await expect(sendSms("09120000000", "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    await expect(sendSms("09120009002", "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    await expect(sendSms("09120009001", "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    await expect(sendSmsBulk(["09120000510", "09120000000"], "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ignores prior trial numbers listed in SMS_TEST_ALLOWLIST", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "k",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "true",
      SMS_TEST_ALLOWLIST: "09120000510,989120009002,09120009001",
    })
    await expect(sendSms("09120009002", "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    await expect(sendSms("09120009001", "hi")).resolves.toEqual({
      ok: false,
      error: SMS_ALLOWLIST_BLOCKED,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("allows only 09120000510 forms through the gate", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: true, list: [1] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "k",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "true",
    })
    const day = { now: new Date("2026-06-15T10:00:00+03:30") }
    await expect(sendSms("09120000510", "hi", null, day)).resolves.toMatchObject({ ok: true })
    await expect(sendSms("+989120000510", "hi", null, day)).resolves.toMatchObject({ ok: true })
    await expect(sendSms("989120000510", "hi", null, day)).resolves.toMatchObject({ ok: true })
  })
})

describe("ssmss mocked HTTP", () => {
  it("send posts form-encoded sms_send over https", async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect(init?.method).toBe("POST")
      expect(String(init?.headers && (init.headers as Record<string, string>)["content-type"])).toContain(
        "application/x-www-form-urlencoded",
      )
      const body = String(init?.body)
      expect(body).toContain("api_key=")
      expect(body).toContain("receiver_number=09120000510")
      expect(body).toContain("sender_number=3000100")
      expect(body).toContain("note_arr=")
      expect(body).toContain("onlysend=no")
      expect(body).toContain("flash=no")
      expect(body).toContain("show_faktor=no")
      expect(body).toContain("date=0")
      expect(body).not.toContain("onlysend=1")
      return new Response(JSON.stringify({ result: true, list: [99] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    setEnv({
      SMS_PROVIDER: "ssmss",
      SMS_API_KEY: "test-key",
      SMS_SENDER: "3000100",
      SMS_SEND_ENABLED: "true",
    })
    await expect(
      sendSms("09120000510", "سلام", null, { now: new Date("2026-06-15T10:00:00+03:30") }),
    ).resolves.toEqual({
      ok: true,
      providerMessageId: "99",
      text: "سلام",
    })
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://ssmss.ir/webservice/rest/sms_send")
  })
})

describe("recallBody", () => {
  const base = {
    clinicName: "ساختمان ویشنو",
    patientName: "علی رضایی",
    dueDate: "2026-09-01T08:00:00.000Z",
  } as const

  it("نوع پیگیری در متن می‌آید", () => {
    expect(recallBody({ ...base, kind: "touch_up" })).toContain("ترمیم")
    expect(recallBody({ ...base, kind: "repeat" })).toContain("تزریق دوم")
    expect(recallBody({ ...base, kind: "rebook" })).toContain("نوبت مجدد")
  })

  it("نام بیمار، تاریخ و نام کلینیک هر سه هستند", () => {
    const body = recallBody({ ...base, kind: "touch_up" })
    expect(body).toContain("علی رضایی")
    expect(body).toContain("ساختمان ویشنو")
    // تاریخ جلالی با ارقام فارسی
    expect(body).toMatch(/[۰-۹]{4}\/[۰-۹]{2}\/[۰-۹]{2}/)
  })

  /**
   * فارسی `UCS-2` است: تا ۷۰ نویسه یک قطعه. عبور از این مرز هزینهٔ **هر**
   * پیامک را دو برابر می‌کند، پس مرز باید تست داشته باشد نه حسنِ نیت.
   */
  it("با بلندترین نامِ محتمل هم یک قطعه می‌ماند", () => {
    for (const kind of ["touch_up", "repeat", "rebook"] as const) {
      const body = recallBody({ ...base, kind, patientName: "محمدحسین نمونه‌زاده" })
      expect(body.length, `${kind}: ${body}`).toBeLessThanOrEqual(70)
    }
  })
})

describe("smsSegments", () => {
  it("۷۰ نویسه یک قطعه است، ۷۱ نویسه دو قطعه", () => {
    expect(smsSegments("ا".repeat(70))).toBe(1)
    expect(smsSegments("ا".repeat(71))).toBe(2)
  })

  it("متن خالی صفر قطعه است", () => {
    expect(smsSegments("")).toBe(0)
  })

  it("قطعه‌های بعدی ۶۷ نویسه‌اند، نه ۷۰", () => {
    // ۱۳۴ = ۲×۶۷ — اگر مبنا ۷۰ گرفته شود این ۲ می‌شود ولی درستش هم ۲ است؛
    // ۱۳۵ تفاوت را نشان می‌دهد
    expect(smsSegments("ا".repeat(134))).toBe(2)
    expect(smsSegments("ا".repeat(135))).toBe(3)
  })

  it("اموجی خارج از BMP یک نویسه شمرده می‌شود، نه دو", () => {
    // با `.length` این ۱۴۰ می‌شد و بی‌جهت دو قطعه اعلام می‌کرد
    expect(smsSegments("😀".repeat(70))).toBe(1)
  })
})

describe("matchesCtaCode", () => {
  it("رقم فارسی و عربی‌ـهندی و لاتین یکی‌اند", () => {
    for (const reply of ["7", "۷", "٧", " ۷ "]) {
      expect(matchesCtaCode(reply, "7"), reply).toBe(true)
    }
  })

  it("کد چندرقمی هم می‌خورد", () => {
    expect(matchesCtaCode("۱۲", "12")).toBe(true)
  })

  it("«کد ۷» هم پذیرفته می‌شود چون متن کمپین همان را می‌خواهد", () => {
    expect(matchesCtaCode("کد ۷", "7")).toBe(true)
  })

  it("عددِ داخل جمله ادعا نمی‌شود — این کل راهبرد ضدِ مثبتِ کاذب است", () => {
    expect(matchesCtaCode("ساعت 7 میام", "7")).toBe(false)
    expect(matchesCtaCode("۷۰۰ تومان", "7")).toBe(false)
  })

  it("کد خالی هیچ‌چیز را نمی‌خورد", () => {
    expect(matchesCtaCode("7", "")).toBe(false)
    expect(matchesCtaCode("", "7")).toBe(false)
  })

  it("کد کمپین اگر فارسی ذخیره شده بود هم می‌خورد", () => {
    expect(matchesCtaCode("7", "۷")).toBe(true)
  })
})

describe("inboundDedupKey", () => {
  const at = new Date("2026-08-25T10:00:00Z")

  it("همان پیام همان کلید را می‌دهد — کشیدن دوبارهٔ بایگانی بی‌ضرر است", () => {
    expect(inboundDedupKey("09121113333", at, "7")).toBe(inboundDedupKey("09121113333", at, "7"))
  })

  it("تفاوت در شماره، زمان یا متن، کلید را عوض می‌کند", () => {
    const base = inboundDedupKey("09121113333", at, "7")
    expect(inboundDedupKey("09121113334", at, "7")).not.toBe(base)
    expect(inboundDedupKey("09121113333", new Date(at.getTime() + 1000), "7")).not.toBe(base)
    expect(inboundDedupKey("09121113333", at, "8")).not.toBe(base)
  })
})

describe("reminderBody", () => {
  it("leaves the internal booking note out of a serviceless reminder", () => {
    const body = reminderBody({ clinicName: "کلینیک", patientName: "آزمون", startsAt: "2026-10-10T08:30:00Z", serviceName: null })
    expect(body.startsWith("آزمون عزیز، یادآوری نوبت: ")).toBe(true)
  })
})
