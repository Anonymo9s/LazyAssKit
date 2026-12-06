import { describe, expect, it } from "vitest"
import { jsonError, parseLimit, parsePaging } from "./api-utils"

const q = (s: string) => new URLSearchParams(s)

/**
 * این تست‌ها سقفِ عددیِ ورودیِ کاربر را قفل می‌کنند. هر بندش یک شکستِ **دیده‌شده**
 * است، نه حدس:
 * - `50.7` روی `GET /recalls` یک `500`ِ بی‌بدنه داد (`limit 50.7` در پستگرس).
 * - `NaN` خطرناک‌تر است: `drizzle` بندِ `LIMIT` را برای `NaN` **اصلاً نمی‌سازد**،
 *   یعنی کوئری بی‌سقف می‌شود. تنها چیزی که جلویش را می‌گیرد `|| fallback` است،
 *   پس عوض‌شدنش به `??` باید همین‌جا قرمز شود.
 */
describe("parseLimit", () => {
  it("نبودِ پارامتر پیش‌فرض می‌دهد", () => {
    expect(parseLimit(q(""), "n", 50, 500)).toBe(50)
  })

  it("مقدارِ درست را همان‌طور می‌دهد", () => {
    expect(parseLimit(q("n=60"), "n", 50, 500)).toBe(60)
  })

  it("کسرِ اعشاری بریده می‌شود، نه گرد", () => {
    expect(parseLimit(q("n=50.7"), "n", 50, 500)).toBe(50)
    expect(parseLimit(q("n=99.9"), "n", 50, 500)).toBe(99)
  })

  it("بالاتر از سقف به سقف بسته می‌شود", () => {
    expect(parseLimit(q("n=99999"), "n", 50, 500)).toBe(500)
    expect(parseLimit(q("n=1e999"), "n", 50, 500)).toBe(500)
    expect(parseLimit(q("n=Infinity"), "n", 50, 500)).toBe(500)
  })

  it("پایین‌تر از کف به پیش‌فرض برمی‌گردد", () => {
    expect(parseLimit(q("n=1"), "n", 50, 500)).toBe(50)
    expect(parseLimit(q("n=0"), "n", 50, 500)).toBe(50)
    expect(parseLimit(q("n=-5"), "n", 50, 500)).toBe(50)
    expect(parseLimit(q("n=-Infinity"), "n", 50, 500)).toBe(50)
  })

  it("ورودیِ بی‌معنا هرگز `NaN` بیرون نمی‌دهد", () => {
    for (const raw of ["abc", "", " ", "null", "1,000", "٥٠"]) {
      const got = parseLimit(q(`n=${encodeURIComponent(raw)}`), "n", 50, 500)
      expect(Number.isInteger(got), `ورودی ${JSON.stringify(raw)}`).toBe(true)
      expect(got).toBe(50)
    }
  })
})

/**
 * `code` اختیاری است — کلاینت (مثلاً `consumables-view.tsx`) رفتار را از روی
 * این کد تشخیص می‌دهد، نه پیامِ فارسی که می‌تواند عوض شود.
 */
describe("jsonError", () => {
  it("بدونِ code فقط error می‌دهد", async () => {
    const body = await jsonError(409, "پیام").json()
    expect(body).toEqual({ error: "پیام" })
  })

  it("با code هر دو را می‌دهد", async () => {
    const body = await jsonError(409, "پیام", "usage_locked").json()
    expect(body).toEqual({ error: "پیام", code: "usage_locked" })
  })
})

/** همان دستهٔ خطا، روی صفحه‌بندیِ استاندارد */
describe("parsePaging", () => {
  it("پیش‌فرض‌ها", () => {
    expect(parsePaging(q(""))).toEqual({ page: 1, pageSize: 25, offset: 0 })
  })

  it("`offset` از صفحه و اندازه ساخته می‌شود", () => {
    expect(parsePaging(q("page=3&pageSize=20"))).toEqual({ page: 3, pageSize: 20, offset: 40 })
  })

  it("ورودیِ نامعتبر و مرزی هرگز به پستگرس نمی‌رسد", () => {
    // `?page=1e21` پیش از سقف مستقیم به `offset` می‌رفت و `500` می‌داد
    expect(parsePaging(q("page=1e21")).page).toBe(1_000_000)
    expect(parsePaging(q("pageSize=99999")).pageSize).toBe(100)
    expect(parsePaging(q("page=abc&pageSize=abc"))).toEqual({ page: 1, pageSize: 25, offset: 0 })
    expect(parsePaging(q("page=-4&pageSize=-4"))).toEqual({ page: 1, pageSize: 1, offset: 0 })
    expect(parsePaging(q("page=2.9&pageSize=10.9"))).toEqual({ page: 2, pageSize: 10, offset: 10 })
  })
})
