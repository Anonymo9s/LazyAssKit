import { tehranTimeOfDay } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { SMS_ALLOWLIST_BLOCKED } from "@/lib/sms-providers/guards"
import { smsPolicyCategoryForKind } from "@/lib/sms-kinds"

/** Stable machine code for quiet-hours deferral (outbox stays queued). */
export const SMS_POLICY_QUIET_HOURS = "quiet_hours" as const

/** DB lastError marker for campaign quiet-hours pause (no new enum / migration). */
export const QUIET_PAUSE_PREFIX = "PAUSE_QUIET|" as const

export type SmsPolicyCategory = "operational" | "marketing"

export type SmsPolicyInput = {
  now: Date
  category: SmsPolicyCategory
  text: string
}

export type SmsPolicyResult =
  | { ok: true; text: string }
  | { ok: false; reason: string; code: typeof SMS_POLICY_QUIET_HOURS }

/** Default brand when tenant display name is missing — never «کلینیک». */
export const DEFAULT_SMS_BRAND = "ویشنو"

export function smsBrandName(tenantName: string | null | undefined): string {
  const name = typeof tenantName === "string" ? tenantName.trim() : ""
  return name || DEFAULT_SMS_BRAND
}

/** Map outbox kind → quiet-hours category from `SMS_KIND_REGISTRY` consent class. */
export function smsCategoryForKind(kind: string): SmsPolicyCategory {
  return smsPolicyCategoryForKind(kind)
}

function tehranMinutes(now: Date): number {
  const [h, m] = tehranTimeOfDay(now).split(":").map(Number)
  return h * 60 + m
}

export function quietHoursWindowLabel(category: SmsPolicyCategory): string {
  return category === "marketing" ? "۹ تا ۲۰" : "۸ تا ۲۱"
}

/** Next wall-clock HH:mm (Tehran) when sends of this category become allowed again. */
export function nextQuietHoursResumeHhmm(category: SmsPolicyCategory, _now?: Date): string {
  void _now // reserved when resume must land on the following calendar day
  const start = category === "marketing" ? 9 : 8
  return `${String(start).padStart(2, "0")}:00`
}

export function quietHoursReason(category: SmsPolicyCategory): string {
  const windowLabel = quietHoursWindowLabel(category)
  const resume = category === "marketing" ? "۹ صبح" : "۸ صبح"
  return (
    `الان خارج از ساعت مجاز ارسال است (${windowLabel}). ` +
    `پیام در صف می‌ماند؛ از ساعت ${resume} دوباره ارسال را بزنید.`
  )
}

/**
 * Pure SMS compliance policy — no I/O.
 * Quiet hours (Asia/Tehran, DST-free): operational [08:00, 21:00), marketing [09:00, 20:00).
 */
export function evaluateSmsPolicy(input: SmsPolicyInput): SmsPolicyResult {
  const minutes = tehranMinutes(input.now)
  const allowed =
    input.category === "marketing"
      ? minutes >= 9 * 60 && minutes < 20 * 60
      : minutes >= 8 * 60 && minutes < 21 * 60

  if (!allowed) {
    return {
      ok: false,
      code: SMS_POLICY_QUIET_HOURS,
      reason: quietHoursReason(input.category),
    }
  }

  // Owner 2026-12-05: no automatic service-line footer; text passes through unchanged.
  return {
    ok: true,
    text: input.text,
  }
}

export function isSmsQuietHoursFailure(result: {
  ok: false
  code?: string
}): boolean {
  return result.code === SMS_POLICY_QUIET_HOURS
}

export function encodeQuietPause(resumeHhmm: string, reason: string): string {
  return `${QUIET_PAUSE_PREFIX}${resumeHhmm}|${reason}`
}

export function parseQuietPause(
  lastError: string | null | undefined,
): { resumeAt: string; reason: string } | null {
  if (!lastError?.startsWith(QUIET_PAUSE_PREFIX)) return null
  const rest = lastError.slice(QUIET_PAUSE_PREFIX.length)
  const bar = rest.indexOf("|")
  if (bar < 0) return null
  return { resumeAt: rest.slice(0, bar), reason: rest.slice(bar + 1) }
}

/** Staff-facing copy — translate soak lock only here; guards.ts stays English. */
export function staffFacingSmsError(error: string): string {
  if (error === SMS_ALLOWLIST_BLOCKED || error === "blocked by allowlist") {
    return "این شماره در فهرست مجاز ارسال آزمایشی نیست."
  }
  return error
}

export function remindSmsResultCopy(result: {
  status: string
  reason?: string
}): { kind: "queued" | "sent"; text: string } {
  if (result.status === "queued") {
    return {
      kind: "queued",
      text: result.reason?.trim() || quietHoursReason("operational"),
    }
  }
  return { kind: "sent", text: "پیامک یادآوری ارسال شد" }
}

export function sendQueuedResultCopy(result: {
  sent: number
  failed: number
  deferred?: number
  reason?: string
}): { kind: "ok" | "held"; text: string } {
  const deferred = result.deferred ?? 0
  if (deferred > 0) {
    const reason = result.reason?.trim() || quietHoursReason("operational")
    const parts: string[] = []
    if (result.sent > 0) parts.push(`${toPersianDigits(String(result.sent))} ارسال شد`)
    if (result.failed > 0) parts.push(`${toPersianDigits(String(result.failed))} ناموفق`)
    parts.push(`${toPersianDigits(String(deferred))} در صف ماند`)
    parts.push(reason)
    return { kind: "held", text: parts.join(" · ") }
  }
  return {
    kind: "ok",
    text: `${toPersianDigits(String(result.sent))} ارسال شد · ${toPersianDigits(String(result.failed))} ناموفق`,
  }
}
