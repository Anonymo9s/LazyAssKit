import { describe, expect, it } from "vitest"
import { API_TOKEN_PREFIX, generateApiToken, hashApiToken, parseBearer } from "./api-token"

describe("generateApiToken", () => {
  it("پیشوند دارد و تکراری نیست", () => {
    const a = generateApiToken()
    const b = generateApiToken()
    expect(a.startsWith(API_TOKEN_PREFIX)).toBe(true)
    expect(a).not.toBe(b)
    // ۳۲ بایت base64url = ۴۳ کاراکتر
    expect(a.length).toBe(API_TOKEN_PREFIX.length + 43)
  })
})

describe("hashApiToken", () => {
  it("قطعی است و توکن خام را برنمی‌گرداند", () => {
    const raw = generateApiToken()
    const hash = hashApiToken(raw)
    expect(hash).toBe(hashApiToken(raw))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain(raw.slice(API_TOKEN_PREFIX.length))
  })
})

describe("parseBearer", () => {
  const token = generateApiToken()

  it("هدر درست را می‌پذیرد", () => {
    expect(parseBearer(`Bearer ${token}`)).toBe(token)
    expect(parseBearer(`  Bearer\t${token} `)).toBe(token)
  })

  it("نام طرح بی‌تفاوت به بزرگی حروف است (RFC 7235)", () => {
    expect(parseBearer(`bearer ${token}`)).toBe(token)
  })

  it("توکن بدون پیشوند رد می‌شود — پیش از رسیدن به دیتابیس", () => {
    expect(parseBearer("Bearer abcdefghijklmnopqrstuvwxyz")).toBeNull()
  })

  it("هر چیز دیگری null است", () => {
    for (const bad of [null, undefined, "", token, `Basic ${token}`, "Bearer lak_short"]) {
      expect(parseBearer(bad)).toBeNull()
    }
  })

  it("هدر خیلی بلند رد می‌شود", () => {
    expect(parseBearer(`Bearer ${"a".repeat(257)}`)).toBeNull()
  })
})
