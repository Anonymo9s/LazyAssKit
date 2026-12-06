/**
 * انواع پیامک عملیاتی که بدون کمپین صف می‌شوند.
 * پیش‌فرض‌ها از `SMS_KIND_REGISTRY` — کلیدِ غایب یعنی مقدار defaultAutoEnabled.
 */
import {
  AUTO_SMS_KINDS,
  AUTO_SMS_LABELS,
  SMS_KIND_REGISTRY,
  type AutoSmsKind,
} from "./sms-kinds"

export { AUTO_SMS_KINDS, AUTO_SMS_LABELS, type AutoSmsKind }

export function smsConfigOf(config: unknown): Record<string, unknown> {
  const raw = ((config ?? {}) as Record<string, unknown>).sms
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
}

/** نقشهٔ روشن/خاموش — کلیدِ غایب یعنی defaultAutoEnabled از رجیستری */
export function autoSmsEnabledOf(config: unknown): Record<AutoSmsKind, boolean> {
  const sms = smsConfigOf(config)
  const raw = (sms.auto_enabled ?? {}) as Record<string, unknown>
  const out = {} as Record<AutoSmsKind, boolean>
  for (const kind of AUTO_SMS_KINDS) {
    out[kind] =
      kind in raw ? raw[kind] === true : SMS_KIND_REGISTRY[kind].defaultAutoEnabled
  }
  return out
}

export function isAutoSmsEnabled(config: unknown, kind: AutoSmsKind): boolean {
  return autoSmsEnabledOf(config)[kind]
}

/**
 * Per-kind “send now” (skip outbox wait / act like remind-sms).
 * Default from registry — owner picks which kinds go instant; undecided ⇒ defaultInstantSend.
 * Provider immediacy (`onlysend=no`) is separate and always applies to ssmss HTTP.
 */
export function instantSmsEnabledOf(config: unknown): Record<AutoSmsKind, boolean> {
  const sms = smsConfigOf(config)
  const raw = (sms.instant_send ?? {}) as Record<string, unknown>
  const out = {} as Record<AutoSmsKind, boolean>
  for (const kind of AUTO_SMS_KINDS) {
    out[kind] =
      kind in raw ? raw[kind] === true : SMS_KIND_REGISTRY[kind].defaultInstantSend
  }
  return out
}

export function isInstantSmsEnabled(config: unknown, kind: AutoSmsKind): boolean {
  return instantSmsEnabledOf(config)[kind]
}
