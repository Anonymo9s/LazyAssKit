import { describe, expect, it } from "vitest"
import { lowStockCount, stockLevel, stockThreshold } from "@/lib/stock"

describe("stockLevel", () => {
  it("آستانهٔ ثبت‌شده جای حدس را می‌گیرد", () => {
    expect(stockThreshold({ stock: 0, minStock: 3, packRatio: 10 })).toBe(3)
    expect(stockThreshold({ stock: 0, packRatio: 10 })).toBe(0)
    expect(stockThreshold({ stock: 0 })).toBe(0)
  })

  it("صفر و خالی یکی نیستند", () => {
    // آستانهٔ صفر یعنی «فقط وقتی تمام شد»
    expect(stockLevel({ stock: 1, minStock: 0 })).toBe("ok")
    expect(stockLevel({ stock: 1, minStock: null })).toBe("ok")
    expect(stockLevel({ stock: 0, minStock: 0 })).toBe("out")
  })

  it("وسیله موجودی ندارد پس کسری هم ندارد", () => {
    expect(stockLevel({ stock: 0, category: "وسایل" })).toBe("ok")
  })

  it("شمارِ نشان، هم تمام‌شده را می‌گیرد هم کسری را", () => {
    expect(
      lowStockCount([
        { stock: 0, category: "مواد" },
        { stock: 2, minStock: 5, category: "مصرفی" },
        { stock: 9, minStock: 5, category: "مصرفی" },
        { stock: 0, category: "وسایل" },
      ]),
    ).toBe(2)
  })
})
