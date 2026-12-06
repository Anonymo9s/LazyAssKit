import { describe, expect, it } from "vitest"
import { avgReadSeconds, effectiveArticleStatus, magazineUrl } from "./article"

const NOW = new Date("2026-08-08T12:00:00Z")

describe("effectiveArticleStatus", () => {
  it("زمان انتشار گذشته را منتشرشده می‌بیند", () => {
    expect(effectiveArticleStatus("scheduled", new Date("2026-08-08T11:59:59Z"), NOW)).toBe("published")
  })

  it("زمان انتشار آینده هنوز زمان‌بندی‌شده است", () => {
    expect(effectiveArticleStatus("scheduled", new Date("2026-08-08T12:00:01Z"), NOW)).toBe("scheduled")
  })

  it("پیش‌نویس با گذشتن زمان منتشر نمی‌شود", () => {
    expect(effectiveArticleStatus("draft", new Date("2020-01-01T00:00:00Z"), NOW)).toBe("draft")
  })

  it("بدون زمان انتشار و با تاریخ نامعتبر، وضعیت ذخیره‌شده می‌ماند", () => {
    expect(effectiveArticleStatus("scheduled", null, NOW)).toBe("scheduled")
    expect(effectiveArticleStatus("scheduled", "نامعتبر", NOW)).toBe("scheduled")
  })
})

describe("magazineUrl", () => {
  it("پایه از config مستأجر می‌آید و بر متغیر محیطی مقدم است", () => {
    expect(magazineUrl({ magazine_base_url: "https://a.ir/mag/" }, "botox", "https://b.ir")).toBe(
      "https://a.ir/mag/botox",
    )
  })

  it("نبودِ config یعنی متغیر محیطی", () => {
    expect(magazineUrl({}, "botox", "https://b.ir")).toBe("https://b.ir/botox")
    expect(magazineUrl(null, "botox", "https://b.ir")).toBe("https://b.ir/botox")
  })

  it("بدون هیچ پایه‌ای نشانی نسبی می‌دهد، نه دامنه حدسی", () => {
    expect(magazineUrl({}, "botox", undefined)).toBe("/botox")
  })
})

describe("avgReadSeconds", () => {
  it("بدون بازدید null است نه صفر", () => {
    expect(avgReadSeconds(0, 0)).toBeNull()
  })

  it("میانگین گرد می‌شود", () => {
    expect(avgReadSeconds(100, 3)).toBe(33)
  })
})
