import { describe, expect, it } from "vitest"
import { bookingConfirmationBody, bookingConfirmationVars } from "./booking-confirmation-sms"
import { instantSmsSettingKinds } from "./sms-kinds"
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_TEMPLATE_VAR_HINTS,
  renderSmsTemplate,
} from "./sms-templates"

describe("bookingConfirmationBody", () => {
  it("renders exact Persian template with Jalali date and Tehran HH:mm", () => {
    const body = bookingConfirmationBody({
      patientName: "سارا",
      startsAt: new Date("2026-06-15T10:30:00+03:30"),
    })
    expect(body).toBe("سارا عزیز، نوبت شما در تاریخ ۲۵ خرداد ۱۴۰۵ ساعت ۱۰:۳۰ ثبت شد.")
  })

  it("supports Latin {name}/{date}/{time} as aliases of FA keys", () => {
    const vars = bookingConfirmationVars("سارا", new Date("2026-06-15T10:30:00+03:30"))
    expect(vars.name).toBe(vars.نام)
    expect(vars.date).toBe(vars.تاریخ)
    expect(vars.time).toBe(vars.ساعت)
    const latin = renderSmsTemplate(
      "{name} عزیز، نوبت شما در تاریخ {date} ساعت {time} ثبت شد.",
      vars,
    )
    expect(latin).toBe(bookingConfirmationBody({ patientName: "سارا", startsAt: "2026-06-15T10:30:00+03:30" }))
  })

  it("falls back to default when saved template renders empty", () => {
    const vars = bookingConfirmationVars("سارا", new Date("2026-06-15T10:30:00+03:30"))
    const broken = renderSmsTemplate("{unknown} {also_missing}", vars)
    expect(broken).toBe("")
    const body = broken || bookingConfirmationBody({ patientName: "سارا", startsAt: "2026-06-15T10:30:00+03:30" })
    expect(body).toBe("سارا عزیز، نوبت شما در تاریخ ۲۵ خرداد ۱۴۰۵ ساعت ۱۰:۳۰ ثبت شد.")
  })

  it("uses advertised FA vars for booking_confirmation (no clinic/deposit)", () => {
    const vars = bookingConfirmationVars("سارا", new Date("2026-06-15T10:30:00+03:30"))
    expect(SMS_TEMPLATE_VAR_HINTS.booking_confirmation).toEqual(["نام", "تاریخ", "ساعت"])
    const viaHint = renderSmsTemplate(DEFAULT_SMS_TEMPLATES.booking_confirmation, {
      نام: vars.نام,
      تاریخ: vars.تاریخ,
      ساعت: vars.ساعت,
    })
    expect(viaHint).toBe(
      bookingConfirmationBody({ patientName: "سارا", startsAt: "2026-06-15T10:30:00+03:30" }),
    )
    expect(viaHint).not.toContain("کلینیک")
    expect(viaHint).not.toContain("ویشنو")
    expect(viaHint).not.toContain("ریال")
  })
})

describe("instantSmsSettingKinds", () => {
  it("hides booking_confirmation (no instant path)", () => {
    expect(instantSmsSettingKinds()).not.toContain("booking_confirmation")
    expect(instantSmsSettingKinds().length).toBeGreaterThan(0)
  })
})
