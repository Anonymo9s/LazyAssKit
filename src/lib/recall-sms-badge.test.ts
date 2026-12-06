import { describe, expect, it } from "vitest"
import { formatJalali, formatTehranTime } from "@/lib/date"
import { recallSmsBadgeLabel } from "@/lib/recall-sms-badge"

describe("recallSmsBadgeLabel", () => {
  it("sent shows Jalali date + Tehran time", () => {
    const sentAt = "2026-06-15T10:30:00+03:30"
    expect(recallSmsBadgeLabel("sent", sentAt)).toBe(
      `پیامک رفت · ${formatJalali(sentAt)} ${formatTehranTime(sentAt)}`,
    )
  })

  it("queued and sending show in-queue copy", () => {
    expect(recallSmsBadgeLabel("queued", null)).toBe("پیامک در صف")
    expect(recallSmsBadgeLabel("sending", null)).toBe("پیامک در صف")
  })

  it("failed shows failure copy", () => {
    expect(recallSmsBadgeLabel("failed", null)).toBe("پیامک ناموفق")
  })

  it("none returns nothing", () => {
    expect(recallSmsBadgeLabel(null, null)).toBeNull()
    expect(recallSmsBadgeLabel(undefined, undefined)).toBeNull()
  })
})
