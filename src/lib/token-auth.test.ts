import { describe, expect, it } from "vitest"
import { isScopeDisabled, tokenDecision } from "./api-token"

// دروازهٔ کل سطح بیرونی همین تابع است — گزاره‌های امنیتی‌اش تست رگرسیونی دارند.
// `reports_ro` دامنهٔ زندهٔ فقط‌خواندنی است. مجموعهٔ دامنه‌های قطع خالی است.
describe("tokenDecision", () => {
  it("توکن ناشناخته 401 می‌گیرد", () => {
    expect(tokenDecision(null, "magazine")).toMatchObject({ ok: false, status: 401 })
    expect(tokenDecision(undefined, "baryon")).toMatchObject({ ok: false, status: 401 })
  })

  it("توکن غیرفعال حتی با scope درست رد می‌شود", () => {
    expect(tokenDecision({ active: false, scope: "magazine" }, "magazine")).toMatchObject({
      ok: false,
      status: 401,
      reason: "inactive",
    })
  })

  it("scope نامنطبق 403 می‌گیرد — هر دو جهت", () => {
    expect(tokenDecision({ active: true, scope: "magazine" }, "baryon")).toMatchObject({
      ok: false,
      status: 403,
    })
    expect(tokenDecision({ active: true, scope: "baryon" }, "magazine")).toMatchObject({
      ok: false,
      status: 403,
    })
  })

  it("فقط توکن فعالِ هم‌scope عبور می‌کند", () => {
    expect(tokenDecision({ active: true, scope: "magazine" }, "magazine")).toEqual({ ok: true })
    expect(tokenDecision({ active: true, scope: "baryon" }, "baryon")).toEqual({ ok: true })
    expect(tokenDecision({ active: true, scope: "reports_ro" }, "reports_ro")).toEqual({ ok: true })
  })

  it("هیچ دامنهٔ زنده‌ای قطع نیست", () => {
    expect(isScopeDisabled("reports_ro")).toBe(false)
    expect(isScopeDisabled("magazine")).toBe(false)
    expect(isScopeDisabled("baryon")).toBe(false)
  })
})
