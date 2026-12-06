// آداپتور پیامک — تنها جایی که با سرویس‌دهنده حرف می‌زند.
//
// پیکربندی از محیط: `SMS_PROVIDER` (`kavenegar` | `ssmss`؛ `smsir` بازنشسته)،
// `SMS_API_KEY`، `SMS_SENDER`. ارسال واقعی فقط با `SMS_SEND_ENABLED=true`.
// بدون پیکربندی، `smsConfigured()` false است و ردیف‌ها `queued` می‌مانند.
// Allowlist: hard-locked to `09120000510` (fail-closed; env cannot expand).
import { formatJalali, formatJalaliLong, formatTehranTime } from "./date"
import { toLatinDigits, toMobile, toPersianDigits } from "./digits"
import { createHash } from "node:crypto"
import {
  recipientAllowlistError,
  recipientsAllowlistError,
  SMS_SEND_DISABLED_ERROR,
  smsSendEnabled,
} from "./sms-providers/guards"
import { getSmsProvider } from "./sms-providers/registry"
import type { BulkResult, InboundMessage, SmsSendResult } from "./sms-providers/types"
import { evaluateSmsPolicy, type SmsPolicyCategory } from "./sms-policy"

export type SmsSendPolicyOptions = {
  now?: Date
  category?: SmsPolicyCategory
}

export type { BulkResult, InboundMessage, SmsSendResult }
export type { SmsDeliveryStatus, SmsProvider, SmsProviderId } from "./sms-providers/types"
export {
  SMS_ALLOWLIST_BLOCKED,
  SMS_HARD_ALLOWLIST,
  SMS_SEND_DISABLED_ERROR,
  recipientAllowlistError,
  recipientsAllowlistError,
  smsSendEnabled,
  smsTestAllowlist,
} from "./sms-providers/guards"
export { createSmsProvider, getSmsProvider } from "./sms-providers/registry"

/**
 * `SMS_SENDER` برای `ssmss` **اجباری** است.
 *
 * برای `kavenegar` عمداً اختیاری است: بعضی کلیدها اجازهٔ **تعیین صریح** خط را
 * ندارند و با `sender` صریح `427` می‌گیرند، در حالی که همان درخواست **بدون**
 * `sender` با خط پیش‌فرضِ حساب می‌رود.
 */
export function smsConfigured(): boolean {
  return getSmsProvider().configured()
}

/**
 * یک پیامک به یک شماره — خطا برمی‌گردد، پرت نمی‌شود (صف باید ادامه بدهد).
 *
 * گاردها (به ترتیب): پیکربندی → `SMS_SEND_ENABLED` → allowlist → سیاست → HTTP.
 * `line` خالی یعنی `SMS_SENDER`.
 */
export async function sendSms(
  to: string,
  body: string,
  line?: string | null,
  policy: SmsSendPolicyOptions = {},
): Promise<SmsSendResult> {
  if (!smsConfigured()) return { ok: false, error: "سرویس پیامک پیکربندی نشده است" }
  if (!smsSendEnabled()) return { ok: false, error: SMS_SEND_DISABLED_ERROR }
  const allowErr = recipientAllowlistError(to)
  if (allowErr) return { ok: false, error: allowErr }
  const evaluated = evaluateSmsPolicy({
    now: policy.now ?? new Date(),
    category: policy.category ?? "operational",
    text: body,
  })
  if (!evaluated.ok) return { ok: false, error: evaluated.reason, code: evaluated.code }
  const sent = await getSmsProvider().send(to, evaluated.text, line)
  if (!sent.ok) return sent
  return { ok: true, providerMessageId: sent.providerMessageId, text: evaluated.text }
}

/** متن یادآوری نوبت — هنگام صف‌شدن رندر و ذخیره می‌شود تا سند بماند */
export function reminderBody(input: {
  clinicName: string
  patientName: string
  startsAt: Date | string
  /** خالی برای نوبتِ بی‌خدمت — توضیحِ داخلیِ منشی به پیامک نمی‌رود */
  serviceName: string | null
}): string {
  const date = formatJalaliLong(
    typeof input.startsAt === "string" ? input.startsAt : input.startsAt.toISOString(),
  )
  const time = toPersianDigits(
    formatTehranTime(typeof input.startsAt === "string" ? input.startsAt : input.startsAt.toISOString()),
  )
  return (
    `${input.patientName} عزیز، یادآوری نوبت${input.serviceName ? ` ${input.serviceName}` : ""}: ` +
    `${date} ساعت ${time} — ${input.clinicName}. ` +
    `در صورت نیاز به تغییر، با ما تماس بگیرید.`
  )
}

/**
 * متن پیگیری (v1.43) — «وقت ترمیم/تزریق دومت رسید».
 *
 * عمداً کوتاه است: فارسی با `UCS-2` رمز می‌شود و هر قطعه فقط ۷۰ نویسه جا
 * دارد، پس یک جملهٔ اضافی هزینهٔ هر پیامک را **دو برابر** می‌کند.
 */
export function recallBody(input: {
  clinicName: string
  patientName: string
  kind: "touch_up" | "repeat" | "rebook"
  dueDate: Date | string
}): string {
  const what =
    input.kind === "touch_up" ? "ترمیم" : input.kind === "rebook" ? "نوبت مجدد" : "تزریق دوم"
  const due = formatJalali(input.dueDate)
  return `${input.patientName} عزیز، وقت ${what} شما ${due} — ${input.clinicName}`
}

// ── کمپین ───────────────────────────────────────────────────────────────────

/**
 * شمارِ قطعهٔ قابل‌محاسبهٔ یک متن.
 *
 * متن فارسی با `UCS-2` رمز می‌شود: یک قطعه ۷۰ نویسه، و از قطعهٔ دوم به بعد
 * ۶۷. `Array.from` عمدی است نه `.length` (اموجی خارج از BMP).
 */
export function smsSegments(body: string): number {
  const length = Array.from(body).length
  if (length === 0) return 0
  return length <= 70 ? 1 : Math.ceil(length / 67)
}

/**
 * یک متن به چند شماره با یک درخواست (یا حلقهٔ امن برای سرویس‌دهنده‌های بدون bulk).
 *
 * همان گاردهای `sendSms`؛ اگر حتی یک گیرنده خارج از allowlist باشد، کل تکه رد
 * می‌شود و هیچ HTTPی زده نمی‌شود.
 */
export async function sendSmsBulk(
  mobiles: string[],
  body: string,
  line?: string | null,
  policy: SmsSendPolicyOptions = {},
): Promise<BulkResult> {
  if (!smsConfigured()) return { ok: false, error: "سرویس پیامک پیکربندی نشده است" }
  if (!smsSendEnabled()) return { ok: false, error: SMS_SEND_DISABLED_ERROR }
  const allowErr = recipientsAllowlistError(mobiles)
  if (allowErr) return { ok: false, error: allowErr }
  const evaluated = evaluateSmsPolicy({
    now: policy.now ?? new Date(),
    category: policy.category ?? "marketing",
    text: body,
  })
  if (!evaluated.ok) return { ok: false, error: evaluated.reason, code: evaluated.code }
  const provider = getSmsProvider()
  if (!provider.sendBulk) return { ok: false, error: "ارسال انبوه برای این سرویس‌دهنده پشتیبانی نمی‌شود" }
  const sent = await provider.sendBulk(mobiles, evaluated.text, line)
  if (!sent.ok) return sent
  return { ok: true, ids: sent.ids, text: evaluated.text }
}

/**
 * خط‌های حساب از **سرویس‌دهندهٔ انتخاب‌شده** — نه URL ثابت sms.ir.
 * `null` یعنی در دسترس نبود؛ صداکننده به خط‌های پیکربندی برمی‌گردد.
 */
export async function fetchSmsLines(): Promise<string[] | null> {
  if (!process.env.SMS_API_KEY) return null
  return getSmsProvider().fetchLines()
}

/** اعتبار باقی‌مانده — `null` یعنی خوانده نشد. مبنای هشدارِ پیش از ارسال است، نه مانع */
export async function fetchSmsCredit(): Promise<number | null> {
  if (!process.env.SMS_API_KEY) return null
  return getSmsProvider().fetchCredit()
}

/**
 * پیام‌های دریافتی از سرویس‌دهندهٔ فعال. ssmss فعلاً `null` (URL forward جدا).
 */
export async function fetchInboundSms(pageSize = 100, pageNumber = 1): Promise<InboundMessage[] | null> {
  if (!process.env.SMS_API_KEY) return null
  const provider = getSmsProvider()
  if (!provider.fetchInbound) return null
  return provider.fetchInbound(pageSize, pageNumber)
}

/**
 * کلید ضدتکرارِ پیام ورودی — چون سرویس‌دهنده شناسهٔ یکتا نمی‌دهد.
 */
export function inboundDedupKey(fromPhone: string, receivedAt: Date, body: string): string {
  return createHash("sha256").update(`${fromPhone}|${receivedAt.getTime()}|${body}`).digest("hex")
}

/**
 * آیا این پاسخ، کدِ `CTA` این کمپین است؟ فقط برابریِ دقیق.
 */
export function matchesCtaCode(body: string, ctaCode: string): boolean {
  const code = toLatinDigits(ctaCode).trim()
  if (!code) return false
  const normalized = toLatinDigits(body)
    .replace(/[‌‏‎]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
  return normalized === code || normalized === `کد ${code}`
}

// ── نقش خط‌ها ───────────────────────────────────────────────────────────────

export type SmsLineRoles = {
  serviceLine: string
  marketingLine: string
  /** ریالِ هر **قطعه** per-خط؛ `null` یعنی مالک هنوز واردش نکرده */
  partPrice: Record<string, number>
}

/**
 * نقش خط‌ها و قیمتشان از `config.sms`؛ نبودِ نقش یعنی برگشت به `SMS_SENDER`.
 */
export function lineRolesOf(config: unknown): SmsLineRoles {
  const raw = ((config ?? {}) as Record<string, unknown>).sms
  const sms = (raw ?? {}) as Record<string, unknown>
  const fallback = process.env.SMS_SENDER ?? ""
  const prices = (sms.part_price ?? {}) as Record<string, unknown>
  const partPrice: Record<string, number> = {}
  for (const [line, value] of Object.entries(prices)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) partPrice[line] = value
  }
  return {
    serviceLine: typeof sms.service_line === "string" ? sms.service_line : fallback,
    marketingLine: typeof sms.marketing_line === "string" ? sms.marketing_line : fallback,
    partPrice,
  }
}

/**
 * خطِ خدماتیِ پیکربندی‌شده — همان که یادآوری و پیگیری و رسید باید از آن بروند.
 * `null` یعنی هنوز چیزی تنظیم نشده؛ آن‌وقت `sendSms` به `SMS_SENDER` برمی‌گردد.
 */
export function serviceLineOf(config: unknown): string | null {
  const raw = ((config ?? {}) as Record<string, unknown>).sms
  const sms = (raw ?? {}) as Record<string, unknown>
  return typeof sms.service_line === "string" && sms.service_line ? sms.service_line : null
}

/** Read-only connectivity probe — credit (+ optional lines); never sends. */
export async function probeSmsProviderHealth(): Promise<{
  ok: boolean
  provider: string
  configured: boolean
  sendEnabled: boolean
  credit: number | null
  lines: string[] | null
  error?: string
}> {
  const provider = getSmsProvider()
  const configured = provider.configured()
  const sendEnabled = smsSendEnabled()
  if (!configured) {
    return {
      ok: false,
      provider: provider.id,
      configured,
      sendEnabled,
      credit: null,
      lines: null,
      error: "سرویس پیامک پیکربندی نشده است",
    }
  }
  try {
    const [credit, lines] = await Promise.all([provider.fetchCredit(), provider.fetchLines()])
    const ok = credit != null || (lines != null && lines.length > 0)
    return {
      ok,
      provider: provider.id,
      configured,
      sendEnabled,
      credit,
      lines,
      error: ok ? undefined : "خواندن اعتبار/خط از سرویس‌دهنده ممکن نشد",
    }
  } catch (error) {
    return {
      ok: false,
      provider: provider.id,
      configured,
      sendEnabled,
      credit: null,
      lines: null,
      error: error instanceof Error ? error.message : "خطای شبکه",
    }
  }
}

export {
  AUTO_SMS_KINDS,
  AUTO_SMS_LABELS,
  autoSmsEnabledOf,
  instantSmsEnabledOf,
  isAutoSmsEnabled,
  isInstantSmsEnabled,
  smsConfigOf,
  type AutoSmsKind,
} from "./sms-auto"

export {
  DEFAULT_SMS_BRAND,
  QUIET_PAUSE_PREFIX,
  SMS_POLICY_QUIET_HOURS,
  encodeQuietPause,
  evaluateSmsPolicy,
  isSmsQuietHoursFailure,
  nextQuietHoursResumeHhmm,
  parseQuietPause,
  quietHoursReason,
  remindSmsResultCopy,
  sendQueuedResultCopy,
  smsBrandName,
  smsCategoryForKind,
  staffFacingSmsError,
} from "./sms-policy"

// re-export for callers that only need mobile normalize via sms facade
export { toMobile }
