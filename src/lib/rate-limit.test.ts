import { describe, expect, it } from "vitest"
import { authAttempts, clientIp, LIMITER_MAX_KEYS, sessionRequests, tokenUsage } from "./rate-limit"

const key = (name: string) => `test:${name}:${Math.random()}`

describe("limiter", () => {
  it("تا سقف اجازه می‌دهد و بعد می‌بندد", () => {
    const k = key("basic")
    expect(authAttempts.hit(k, 3, 60_000)).toBe(false) // ۱
    expect(authAttempts.hit(k, 3, 60_000)).toBe(false) // ۲
    expect(authAttempts.hit(k, 3, 60_000)).toBe(false) // ۳
    expect(authAttempts.hit(k, 3, 60_000)).toBe(true) // ۴
  })

  it("پنجرهٔ منقضی شمارنده را از صفر شروع می‌کند", () => {
    const k = key("expiry")
    expect(authAttempts.hit(k, 1, 0)).toBe(false)
    expect(authAttempts.hit(k, 1, 60_000)).toBe(false)
  })

  it("`over` نگاه می‌کند ولی کلید نمی‌سازد و شمارنده را جلو نمی‌برد", () => {
    const k = key("peek")
    const before = tokenUsage.size()
    expect(tokenUsage.over(k, 1)).toBe(false)
    expect(tokenUsage.size()).toBe(before)
    tokenUsage.hit(k, 1, 60_000)
    tokenUsage.hit(k, 1, 60_000)
    expect(tokenUsage.over(k, 1)).toBe(true)
    expect(tokenUsage.over(k, 1)).toBe(true)
  })

  it("سیل کلید تازه از سقف حافظه عبور نمی‌کند", () => {
    // بدون تخلیهٔ سخت، Map با هر کلید زنده بی‌حد رشد می‌کرد
    for (let i = 0; i < LIMITER_MAX_KEYS + 500; i++) tokenUsage.hit(`flood:${i}`, 5, 60_000)
    expect(tokenUsage.size()).toBeLessThanOrEqual(LIMITER_MAX_KEYS)
  })

  it("دو شمارنده حافظهٔ جدا دارند", () => {
    const k = key("isolated")
    authAttempts.hit(k, 1, 60_000)
    authAttempts.hit(k, 1, 60_000)
    expect(authAttempts.over(k, 1)).toBe(true)
    expect(tokenUsage.over(k, 1)).toBe(false)
  })

  it("شمارندهٔ نشست از دو شمارندهٔ دیگر هم جداست", () => {
    // وگرنه چند صد درخواستِ عادیِ یک کاربر می‌توانست سقفِ ورود را بسوزاند
    const k = key("session")
    sessionRequests.hit(k, 1, 60_000)
    sessionRequests.hit(k, 1, 60_000)
    expect(sessionRequests.over(k, 1)).toBe(true)
    expect(authAttempts.over(k, 1)).toBe(false)
    expect(tokenUsage.over(k, 1)).toBe(false)
  })
})

describe("clientIp", () => {
  const withHeader = (value?: string) =>
    clientIp(new Request("http://x/", { headers: value === undefined ? {} : { "x-forwarded-for": value } }))

  it("از راست می‌شمارد — مقدار سمت چپ کلاینت‌ساخته است", () => {
    // مهاجم `1.1.1.1` را خودش فرستاده؛ پروکسی نشانی واقعی را الحاق کرده
    expect(withHeader("1.1.1.1, 203.0.113.9")).toBe("203.0.113.9")
  })

  it("بدون هدر یعنی نامعلوم، نه حدس", () => {
    expect(withHeader()).toBe("unknown")
    expect(withHeader("")).toBe("unknown")
  })
})
