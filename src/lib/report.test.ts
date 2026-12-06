import { describe, expect, it } from "vitest"
import { MAX_REPORT_DAYS, reportWindow } from "./report"

const ok = (from: string | null, to: string | null, now?: Date) => {
  const w = reportWindow(from, to, now)
  if (!w.ok) throw new Error(w.error)
  return w
}

describe("reportWindow", () => {
  it("مرزها نیمه‌شب تهران‌اند و روز پایان شامل است", () => {
    const w = ok("2026-08-01", "2026-08-02")
    expect(w.from.toISOString()).toBe("2026-07-31T20:30:00.000Z")
    // پایان = نیمه‌شب تهرانِ روز بعدِ `to`
    expect(w.to.toISOString()).toBe("2026-08-02T20:30:00.000Z")
  })

  it("یک روز = ۲۴ ساعت", () => {
    const w = ok("2026-08-01", "2026-08-01")
    expect(w.to.getTime() - w.from.getTime()).toBe(86_400_000)
  })

  it("نیامدن هر دو یعنی ماه شمسی جاری", () => {
    const w = ok(null, null, new Date("2026-08-08T12:00:00Z"))
    // ۱۴۰۵/۰۵/۰۱ برابر ۲۰۲۶-۰۷-۲۳ است
    expect(w.from.toISOString()).toBe("2026-07-22T20:30:00.000Z")
    expect(w.to.getTime()).toBeGreaterThan(w.from.getTime())
  })

  it("فقط یکی از دو مرز رد می‌شود", () => {
    expect(reportWindow("2026-08-01", null)).toEqual({ ok: false, error: expect.any(String) })
    expect(reportWindow(null, "2026-08-01")).toEqual({ ok: false, error: expect.any(String) })
  })

  it("شکل و مقدار نامعتبر رد می‌شود", () => {
    expect(reportWindow("2026/08/01", "2026-08-02").ok).toBe(false)
    expect(reportWindow("2026-02-30", "2026-03-01").ok).toBe(false)
    expect(reportWindow("2026-08-02", "2026-08-01").ok).toBe(false)
  })

  it("بازه بلندتر از سقف رد می‌شود", () => {
    expect(reportWindow("2020-01-01", "2030-01-01").ok).toBe(false)
    // درست روی مرز سقف هنوز قبول است
    expect(reportWindow("2026-01-01", "2026-12-31").ok).toBe(true)
    expect(MAX_REPORT_DAYS).toBe(366)
  })
})
