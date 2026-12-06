import { describe, expect, it } from "vitest"
import {
  DEFAULT_SMS_TEMPLATES,
  renderSmsTemplate,
  smsTemplatesOf,
} from "./sms-templates"

describe("Phase C cancel/reschedule templates", () => {
  it("defaults use Persian placeholders without clinic/deposit", () => {
    expect(DEFAULT_SMS_TEMPLATES.appointment_cancelled).toContain("{نام}")
    expect(DEFAULT_SMS_TEMPLATES.appointment_cancelled).toContain("لغو شد")
    expect(DEFAULT_SMS_TEMPLATES.appointment_rescheduled).toContain("تغییر کرد")
    for (const key of ["appointment_cancelled", "appointment_rescheduled"] as const) {
      const t = DEFAULT_SMS_TEMPLATES[key]
      expect(t).not.toMatch(/\{clinic\}|ویشنو|کلینیک|بیعانه|deposit/i)
    }
  })

  it("renders Persian keys", () => {
    const body = renderSmsTemplate(DEFAULT_SMS_TEMPLATES.appointment_cancelled, {
      نام: "سارا",
      تاریخ: "۱۹ آذر",
      ساعت: "۱۴:۳۰",
    })
    expect(body).toBe("سارا عزیز، نوبت شما در تاریخ ۱۹ آذر ساعت ۱۴:۳۰ لغو شد.")
  })

  it("smsTemplatesOf exposes new keys from defaults", () => {
    const t = smsTemplatesOf({})
    expect(t.appointment_cancelled).toBe(DEFAULT_SMS_TEMPLATES.appointment_cancelled)
    expect(t.appointment_rescheduled).toBe(DEFAULT_SMS_TEMPLATES.appointment_rescheduled)
  })
})
