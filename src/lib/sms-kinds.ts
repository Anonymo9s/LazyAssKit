/**
 * Single source of truth for every **live** `sms_kind` value.
 * Settings UI, outbox labels, policy category, and auto/instant defaults read this map.
 * Keep the shape stable: one exported const keyed by kind (Brief D / #98 adds entries here).
 * No `@/db` import — safe for client components.
 *
 * `payment_receipt` is retired (Owner 2026-12-05): kept only as a legacy enum value so
 * historical outbox rows still read; never offered, never enqueued, never sent.
 */

export const SMS_KINDS = [
  "appointment_reminder",
  "manual",
  "recall",
  "campaign",
  "survey",
  "waitlist_offer",
  "appointment_cancelled",
  "appointment_rescheduled",
  "booking_confirmation",
] as const

export type SmsKind = (typeof SMS_KINDS)[number]

/** Postgres enum leftovers — display only; never insert or send. */
export const LEGACY_SMS_KINDS = ["payment_receipt"] as const
export type LegacySmsKind = (typeof LEGACY_SMS_KINDS)[number]

export const LEGACY_SMS_KIND_LABELS: Record<LegacySmsKind, string> = {
  payment_receipt: "رسید (قدیمی)",
}

/** Stable Persian reason when a legacy queued row is failed without provider HTTP. */
export const RETIRED_SMS_KIND_ERROR = "نوع پیامک رسید پرداخت دیگر ارسال نمی‌شود"

export type SmsConsentClass = "transactional" | "marketing"

export type SmsKindMeta = {
  labelFa: string
  consentClass: SmsConsentClass
  defaultAutoEnabled: boolean
  defaultInstantSend: boolean
}

export const SMS_KIND_REGISTRY = {
  appointment_reminder: {
    labelFa: "یادآوری نوبت",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  manual: {
    labelFa: "دستی",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  recall: {
    labelFa: "پیگیری",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  campaign: {
    labelFa: "کمپین",
    consentClass: "marketing",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  survey: {
    labelFa: "نظرسنجی",
    consentClass: "marketing",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  waitlist_offer: {
    labelFa: "پیشنهاد صف انتظار",
    consentClass: "marketing",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  appointment_cancelled: {
    labelFa: "لغو نوبت",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  appointment_rescheduled: {
    labelFa: "جابه‌جایی نوبت",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
  booking_confirmation: {
    labelFa: "تأیید ثبت نوبت",
    consentClass: "transactional",
    defaultAutoEnabled: false,
    defaultInstantSend: false,
  },
} as const satisfies Record<SmsKind, SmsKindMeta>

export type SmsKindRegistry = typeof SMS_KIND_REGISTRY

/** Operational kinds that appear as auto_enabled / instant_send toggles in settings. */
export const AUTO_SMS_KINDS = [
  "appointment_reminder",
  "recall",
  "survey",
  "waitlist_offer",
  "appointment_cancelled",
  "appointment_rescheduled",
  "booking_confirmation",
] as const satisfies ReadonlyArray<keyof SmsKindRegistry>

export type AutoSmsKind = (typeof AUTO_SMS_KINDS)[number]

/**
 * Instant-send toggles in settings. Booking confirmation only queues on create
 * (no instant path) — hide the dead checkbox.
 */
export function instantSmsSettingKinds(): AutoSmsKind[] {
  return AUTO_SMS_KINDS.filter((kind) => kind !== "booking_confirmation")
}

export const AUTO_SMS_LABELS: Record<AutoSmsKind, string> = Object.fromEntries(
  AUTO_SMS_KINDS.map((kind) => [kind, SMS_KIND_REGISTRY[kind].labelFa]),
) as Record<AutoSmsKind, string>

export function isLegacySmsKind(kind: string): kind is LegacySmsKind {
  return (LEGACY_SMS_KINDS as readonly string[]).includes(kind)
}

export function isLiveSmsKind(kind: string): kind is SmsKind {
  return kind in SMS_KIND_REGISTRY
}

/** Hard block before any sms_outbox insert — never queue retired kinds. */
export function assertSmsOutboxKindWritable(kind: string): void {
  if (isLegacySmsKind(kind) || !isLiveSmsKind(kind)) {
    throw new Error(RETIRED_SMS_KIND_ERROR)
  }
}

/** Wrap outbox insert values so every path hits the hard block. */
export function smsOutboxValues<T extends { kind: SmsKind }>(values: T): T {
  assertSmsOutboxKindWritable(values.kind)
  return values
}

export function smsKindLabelFa(kind: string): string {
  if (isLiveSmsKind(kind)) return SMS_KIND_REGISTRY[kind].labelFa
  if (isLegacySmsKind(kind)) return LEGACY_SMS_KIND_LABELS[kind]
  return kind
}

/** Quiet-hours / policy category from consent class. Legacy → operational (unused for send). */
export function smsPolicyCategoryForKind(kind: string): "operational" | "marketing" {
  if (isLiveSmsKind(kind)) {
    return SMS_KIND_REGISTRY[kind].consentClass === "marketing" ? "marketing" : "operational"
  }
  return "operational"
}
