import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { formatJalali, formatTehranTime } from "@/lib/date"
import { recallSmsBadgeLabel } from "@/lib/recall-sms-badge"

const recallsRoot = join(process.cwd(), "src/app/(app)/recalls")

describe("SMS reminder package UI wiring", () => {
  it("SmsQueueSection enqueues reminderCallDay and labels via helper", () => {
    const src = readFileSync(join(recallsRoot, "page.tsx"), "utf8")
    expect(src).toContain("reminderCallDay")
    expect(src).toContain("reminderCallDayLabel")
    expect(src).toContain("/api/v1/sms/enqueue-reminders?day=")
    expect(src).toContain("صف یادآوری {reminderCallDayLabel()}")
    expect(src).toContain("`نوبتی برای یادآوری ${label} نیست`")
    expect(src).toContain('href="/flow"')
    expect(src).toContain("یادآوری‌های امروز")
    expect(src).toContain("یادآوری پیامکی در تنظیمات خاموش است")
    expect(src).not.toContain('"/api/v1/sms/enqueue-reminders"')
  })

  it("ReminderCalls header has batch button and renders queued from smsStatus", () => {
    const src = readFileSync(join(recallsRoot, "reminder-calls.tsx"), "utf8")
    expect(src).toContain("reminderCallDayLabel")
    expect(src).toContain("صف یادآوری {dayLabel}")
    expect(src).toContain("`نوبتی برای یادآوری ${dayLabel} نیست`")
    expect(src).toContain("/api/v1/sms/enqueue-reminders?day=")
    expect(src).toContain('row.smsStatus === "queued" || row.smsStatus === "sending"')
    expect(src).not.toContain("smsQueued = row.smsStatus === \"queued\" && smsNotes.has")
  })

  it("badge text covers sent/queued/failed/none for render", () => {
    const sentAt = "2026-03-20T14:15:00+03:30"
    expect(recallSmsBadgeLabel("sent", sentAt)).toContain("پیامک رفت ·")
    expect(recallSmsBadgeLabel("sent", sentAt)).toContain(formatJalali(sentAt))
    expect(recallSmsBadgeLabel("sent", sentAt)).toContain(formatTehranTime(sentAt))
    expect(recallSmsBadgeLabel("queued", null)).toBe("پیامک در صف")
    expect(recallSmsBadgeLabel("failed", null)).toBe("پیامک ناموفق")
    expect(recallSmsBadgeLabel(null, null)).toBeNull()
  })

  it("booking panel defaults remindSms on and stays toggleable", () => {
    const src = readFileSync(
      join(process.cwd(), "src/app/(app)/appointments/appointment-panel.tsx"),
      "utf8",
    )
    expect(src).toContain("useState(true)")
    expect(src).toContain("setRemindSms(true)")
    expect(src).toContain("setRemindSms(!remindSms)")
  })
})
