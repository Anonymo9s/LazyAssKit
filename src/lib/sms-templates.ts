// قالب‌های قابل‌ویرایش پیامک عملیاتی در `tenants.config.sms_templates`.

export const SMS_TEMPLATE_KEYS = [
  "appointment_reminder",
  "touch_up",
  "repeat",
  "rebook",
  "survey_thanks",
  "waitlist_offer",
  "appointment_cancelled",
  "appointment_rescheduled",
  "booking_confirmation",
] as const

export type SmsTemplateKey = (typeof SMS_TEMPLATE_KEYS)[number]

export const DEFAULT_SMS_TEMPLATES: Record<SmsTemplateKey, string> = {
  appointment_reminder:
    "{name} عزیز، یادآوری نوبت{service}: {date} ساعت {time} — {clinic}. در صورت نیاز به تغییر، با ما تماس بگیرید.",
  touch_up: "{name} عزیز، وقت ترمیم شما {date} — {clinic}",
  repeat: "{name} عزیز، وقت تزریق دوم شما {date} — {clinic}",
  rebook: "{name} عزیز، وقت نوبت مجدد شما {date} — {clinic}",
  survey_thanks: "{name} عزیز، از مراجعه به {clinic} سپاسگزاریم. ثبت نظر: {link}",
  waitlist_offer:
    "{name} عزیز، نوبت خالی{provider} برای {date} ساعت {time} در {clinic} آزاد شد. برای رزرو پاسخ دهید یا تماس بگیرید.",
  // Phase C — Persian placeholders; no clinic/deposit text
  appointment_cancelled: "{نام} عزیز، نوبت شما در تاریخ {تاریخ} ساعت {ساعت} لغو شد.",
  appointment_rescheduled: "{نام} عزیز، نوبت شما به تاریخ {تاریخ} ساعت {ساعت} تغییر کرد.",
  booking_confirmation: "{نام} عزیز، نوبت شما در تاریخ {تاریخ} ساعت {ساعت} ثبت شد.",
}

export const SMS_TEMPLATE_LABELS: Record<SmsTemplateKey, string> = {
  appointment_reminder: "یادآوری نوبت",
  touch_up: "پیگیری ترمیم",
  repeat: "پیگیری تزریق دوم",
  rebook: "پیگیری نوبت مجدد",
  survey_thanks: "تشکر + لینک نظرسنجی",
  waitlist_offer: "پیشنهاد صف انتظار",
  appointment_cancelled: "لغو نوبت",
  appointment_rescheduled: "جابه‌جایی نوبت",
  booking_confirmation: "تأیید ثبت نوبت",
}

/** Placeholders each template actually substitutes — settings hint must match. */
export const SMS_TEMPLATE_VAR_HINTS: Record<SmsTemplateKey, readonly string[]> = {
  appointment_reminder: ["name", "clinic", "date", "time", "service"],
  touch_up: ["name", "clinic", "date"],
  repeat: ["name", "clinic", "date"],
  rebook: ["name", "clinic", "date"],
  survey_thanks: ["name", "clinic", "link"],
  waitlist_offer: ["name", "provider", "date", "time", "clinic"],
  appointment_cancelled: ["نام", "تاریخ", "ساعت"],
  appointment_rescheduled: ["نام", "تاریخ", "ساعت"],
  booking_confirmation: ["نام", "تاریخ", "ساعت"],
}

export function smsTemplatesOf(config: unknown): Record<SmsTemplateKey, string> {
  const raw = ((config ?? {}) as { sms_templates?: Record<string, unknown> }).sms_templates ?? {}
  const out = { ...DEFAULT_SMS_TEMPLATES }
  for (const key of SMS_TEMPLATE_KEYS) {
    const v = raw[key]
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 500)
  }
  return out
}

export function renderSmsTemplate(
  template: string,
  vars: Record<string, string | null | undefined>,
): string {
  // Keys may be Latin (`{name}`) or Persian (`{نام}`) — Phase C defaults use FA.
  return template.replace(/\{([^}]+)\}/g, (_, key: string) => {
    const v = vars[key]
    return v == null || v === "" ? "" : v
  }).replace(/\s{2,}/g, " ").trim()
}
