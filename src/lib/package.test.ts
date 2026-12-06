import { describe, expect, it } from "vitest"
import {
  consumeSession,
  itemsRemaining,
  packageSalePrice,
  remainingSessions,
  sessionAmount,
  totalSessions,
} from "./package"

const sumAll = (price: number, total: number) =>
  Array.from({ length: total }, (_, i) => sessionAmount(price, total, i)).reduce((a, b) => a + b, 0)

describe("sessionAmount", () => {
  it("تقسیم بدون باقی‌مانده", () => {
    expect(sessionAmount(10_000_000, 10, 0)).toBe(1_000_000)
    expect(sessionAmount(10_000_000, 10, 9)).toBe(1_000_000)
  })

  it("باقی‌مانده گم نمی‌شود — جمع جلسه‌ها دقیقاً قیمت کل است", () => {
    // بدون این تضمین، هر دوره چند ریال از درآمد کلینیک را بی‌صدا می‌بلعید
    for (const [price, total] of [
      [10_000_000, 3],
      [1, 6],
      [999_999_999, 7],
      [12_345_678, 10],
    ] as const) {
      expect(sumAll(price, total)).toBe(price)
    }
  })

  it("قیمت یک ریالی روی شش جلسه فقط یک جلسه را غیرصفر می‌کند", () => {
    const parts = Array.from({ length: 6 }, (_, i) => sessionAmount(1, 6, i))
    expect(parts.filter((p) => p === 1)).toHaveLength(1)
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1)
  })

  it("ورودی خارج از بازه صفر است، نه خطا", () => {
    expect(sessionAmount(100, 0, 0)).toBe(0)
    expect(sessionAmount(100, 2, 2)).toBe(0)
    expect(sessionAmount(100, 2, -1)).toBe(0)
  })
})

describe("remainingSessions", () => {
  it("منفی نمی‌شود", () => {
    expect(remainingSessions(10, 3)).toBe(7)
    expect(remainingSessions(10, 12)).toBe(0)
  })
})

describe("consumeSession", () => {
  const pkg = {
    patientId: "p1",
    price: 900,
    items: [{ serviceId: "s1", sessions: 3 }],
    usedByService: { s1: 1 },
  }

  it("مصرف درست، مبلغ جلسهٔ بعدی را می‌دهد", () => {
    expect(consumeSession(pkg, { patientId: "p1", serviceId: "s1" })).toEqual({ ok: true, amount: 300 })
  })

  it("بیمار دیگر رد می‌شود", () => {
    expect(consumeSession(pkg, { patientId: "p2", serviceId: "s1" }).ok).toBe(false)
  })

  it("خدمتِ بیرون از دوره رد می‌شود", () => {
    expect(consumeSession(pkg, { patientId: "p1", serviceId: "s2" }).ok).toBe(false)
  })

  it("خدمتِ تمام‌شده رد می‌شود حتی اگر خدمت دیگرِ همان دوره مانده داشته باشد", () => {
    const done = { ...pkg, usedByService: { s1: 3 } }
    expect(consumeSession(done, { patientId: "p1", serviceId: "s1" }).ok).toBe(false)
  })
})

describe("دورهٔ چندخدمتی (v1.16)", () => {
  // «دورهٔ پوست»: دو جلسه فیشال بعلاوهٔ دو جلسه پزشک، جمعاً ۴ جلسه از ۸۰۰
  const skin = {
    patientId: "p1",
    price: 800,
    items: [
      { serviceId: "facial", sessions: 2 },
      { serviceId: "doctor", sessions: 2 },
    ],
    usedByService: {} as Record<string, number>,
  }

  it("جمع جلسه‌ها مخرج تقسیم است، نه جلسه‌های یک قلم", () => {
    expect(totalSessions(skin.items)).toBe(4)
    expect(consumeSession(skin, { patientId: "p1", serviceId: "facial" })).toEqual({
      ok: true,
      amount: 200,
    })
  })

  it("تمام‌شدن یک خدمت جلوی خدمت دیگرِ همان دوره را نمی‌گیرد", () => {
    const half = { ...skin, usedByService: { facial: 2 } }
    expect(consumeSession(half, { patientId: "p1", serviceId: "facial" }).ok).toBe(false)
    expect(consumeSession(half, { patientId: "p1", serviceId: "doctor" }).ok).toBe(true)
  })

  it("جمع مبلغ همهٔ جلسه‌ها دقیقاً قیمت دوره می‌شود", () => {
    let used: Record<string, number> = {}
    let sum = 0
    for (const serviceId of ["facial", "facial", "doctor", "doctor"]) {
      const use = consumeSession({ ...skin, usedByService: used }, { patientId: "p1", serviceId })
      if (!use.ok) throw new Error(use.error)
      sum += use.amount
      used = { ...used, [serviceId]: (used[serviceId] ?? 0) + 1 }
    }
    expect(sum).toBe(800)
  })

  it("مانده به تفکیک خدمت درست شمرده می‌شود", () => {
    expect(itemsRemaining(skin.items, { facial: 1 })).toEqual([
      { serviceId: "facial", sessions: 2, used: 1, remaining: 1 },
      { serviceId: "doctor", sessions: 2, used: 0, remaining: 2 },
    ])
  })
})

describe("packageSalePrice", () => {
  it("lets sales (no discount right) sell only at the catalog price", () => {
    expect(packageSalePrice(8_000_000, undefined, false)).toEqual({
      ok: true,
      price: 8_000_000,
      discountShared: 0,
      discountClinic: 0,
    })
    expect(packageSalePrice(8_000_000, 8_000_000, false)).toEqual({
      ok: true,
      price: 8_000_000,
      discountShared: 0,
      discountClinic: 0,
    })
    expect(packageSalePrice(8_000_000, 1, false)).toEqual({
      ok: false,
      status: 403,
      error: "تخفیف فروش دوره فقط از دسترسی منشی یا مدیریت ثبت می‌شود",
    })
  })

  it("untyped price cut defaults markdown to shared when canDiscount", () => {
    expect(packageSalePrice(8_000_000, 6_000_000, true)).toEqual({
      ok: true,
      price: 6_000_000,
      discountShared: 2_000_000,
      discountClinic: 0,
    })
  })

  it("accepts typed shared + clinic discounts (LAZ-69)", () => {
    expect(
      packageSalePrice({
        catalog: 10_000_000,
        discountShared: 1_000_000,
        discountClinic: 500_000,
        canDiscount: true,
      }),
    ).toEqual({
      ok: true,
      price: 8_500_000,
      discountShared: 1_000_000,
      discountClinic: 500_000,
    })
  })

  it("rejects typed discount without canDiscount (provider/sales 403)", () => {
    expect(
      packageSalePrice({
        catalog: 10_000_000,
        discountShared: 1_000_000,
        canDiscount: false,
      }),
    ).toEqual({
      ok: false,
      status: 403,
      error: "تخفیف فروش دوره فقط از دسترسی منشی یا مدیریت ثبت می‌شود",
    })
  })

  it("rejects sale price above catalog", () => {
    expect(packageSalePrice(8_000_000, 8_000_001, true)).toEqual({
      ok: false,
      status: 400,
      error: "قیمت فروش نمی‌تواند از قیمت کاتالوگ دوره بیشتر باشد",
    })
  })

  it("rejects zero/negative net sale price", () => {
    expect(
      packageSalePrice({
        catalog: 1_000_000,
        discountShared: 1_000_000,
        canDiscount: true,
      }),
    ).toEqual({
      ok: false,
      status: 400,
      error: "قیمت فروش باید بزرگ‌تر از صفر باشد",
    })
  })
})
