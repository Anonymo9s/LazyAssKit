// منطق خالص پیگیری: وضعیت اصلی، سطل کار و پنجره هفتگی
import { toPersianDigits } from "./digits"

export type RecallState = "open" | "snoozed" | "booked" | "dismissed"
export type RecallPriority = "normal" | "high" | "urgent"
export type RecallEventKind = "call" | "sms" | "whatsapp" | "result"

export const RECALL_PRIORITY_RANK: Record<RecallPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
}
export type RecallContactOutcome =
  | "answered"
  | "no_answer"
  | "switched_off"
  | "wrong_number"
  | "callback"
  | "booked"
  | "dismissed"

export function stateAfterContactOutcome(
  outcome: Exclude<RecallContactOutcome, "booked" | "dismissed">,
): RecallState {
  return outcome === "callback" ? "snoozed" : "open"
}

const NEXT_STATE: Record<RecallState, readonly RecallState[]> = {
  open: ["snoozed", "booked", "dismissed"],
  snoozed: ["open", "booked", "dismissed"],
  booked: [],
  dismissed: [],
}

export function canTransitionRecallState(from: RecallState, to: RecallState): boolean {
  return NEXT_STATE[from]?.includes(to) ?? false
}

export const CLOSED_RECALL_STATES = ["booked", "dismissed"] as const
export const OPEN_RECALL_STATES = ["open", "snoozed"] as const

/**
 * Ops-cleanup (`db:ops-cleanup`) writes resolutions that start with this
 * prefix. UI shows those dismissed rows as «منقضی», not «منصرف شد».
 */
export const RECALL_OPS_EXPIRE_RESOLUTION_PREFIX = "منقضی — پاکسازی عملیاتی"

export const RECALL_STATE_LABEL: Record<RecallState, string> = {
  open: "باز",
  snoozed: "موکول",
  booked: "نوبت گرفت",
  dismissed: "منصرف شد",
}

/** Status pill copy — ops-expired dismissals read as expired, not walked away. */
export function recallStateLabel(
  state: RecallState,
  resolution?: string | null,
): string {
  if (
    state === "dismissed" &&
    typeof resolution === "string" &&
    resolution.startsWith(RECALL_OPS_EXPIRE_RESOLUTION_PREFIX)
  ) {
    return "منقضی"
  }
  return RECALL_STATE_LABEL[state]
}

/**
 * Weekly «بررسی هفتگی» state scope.
 * - Explicit `state` → already applied by list filters (no extra constraint).
 * - `includeClosed` without `state` → all four states.
 * - Default → open + snoozed only.
 */
export function weeklyOpenStateDefault(filters: {
  state?: RecallState
  includeClosed?: boolean
}): boolean {
  return !filters.state && !filters.includeClosed
}

export type RecallKind = "touch_up" | "repeat" | "rebook"

export const RECALL_KIND_LABEL: Record<RecallKind, string> = {
  touch_up: "ترمیم",
  repeat: "تزریق دوم",
  /** لغو/غیبت (v1.32) — این مراجع باید دوباره نوبت بگیرد */
  rebook: "نوبت ازدست‌رفته",
}

/**
 * چند روز **قبل** از سررسید، پیگیری روی میز منشی بیاید (تصمیم مالک ۲۰۲۶-۰۸-۱۴).
 * زنگ‌زدن در روزِ سررسید دیر است: بیمار باید وقت پیدا کند و بیاید.
 */
export const RECALL_LEAD_DAYS = 7

/**
 * صفِ «تماس‌های بازاریابی» در `/recalls`: اندازهٔ هر «بار» و سقفِ کل.
 *
 * ⚠️ **اینجا خانهٔ مشترکِ سرور و رابط است، عمداً.** پیش‌تر هر طرف عددِ خودش را
 * داشت؛ اگر سقفِ سرور جابه‌جا می‌شد، شرطِ «در راه» در رابط برای همیشه دکمه را
 * غیرفعال نگه می‌داشت — بی‌هیچ خطایی (یافتهٔ بازبینی، `v1.25`). این فایل
 * وابستگیِ سمت‌سروری ندارد، پس هر دو طرف می‌توانند از آن بخوانند.
 */
export const MARKETING_PAGE = 50
/** صفی بلندتر از این یعنی مشکلِ ورودِ داده، نه مشکلِ صفحه‌بندی */
export const MARKETING_MAX = 500

/**
 * «چند روز مانده» از سررسید. مثبت یعنی هنوز نرسیده، صفر یعنی امروز، منفی یعنی
 * گذشته. مبنا **روزِ تهران** است نه ساعت دقیق: منشی «۷ روز دیگه» می‌فهمد،
 * «۶ روز و ۱۱ ساعت» نه.
 */
export function daysUntil(due: Date | string, now: Date): number {
  const startOfDay = (d: Date) =>
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  // هر دو به روزِ دیواری تهران برده می‌شوند تا مرز نیمه‌شب درست بیفتد
  const toTehran = (d: Date) => new Date(d.getTime() + 3.5 * 3_600_000)
  const dueDate = typeof due === "string" ? new Date(due) : due
  if (Number.isNaN(dueDate.getTime())) return 0
  return Math.round(
    (startOfDay(toTehran(dueDate)) - startOfDay(toTehran(now))) / 86_400_000,
  )
}

/** «۷ روز دیگر زمان ترمیم است» — جملهٔ آمادهٔ فهرست پیگیری، با ارقام فارسی */
export function recallDueLabel(kind: RecallKind, daysLeft: number): string {
  const what =
    kind === "touch_up" ? "زمان ترمیم" : kind === "rebook" ? "زمان نوبت مجدد" : "نوبت تزریق دوم"
  const n = (v: number) => toPersianDigits(String(v))
  if (daysLeft > 1) return `${n(daysLeft)} روز دیگر ${what} است`
  if (daysLeft === 1) return `فردا ${what} است`
  if (daysLeft === 0) return `امروز ${what} است`
  return `${n(Math.abs(daysLeft))} روز از ${what} گذشته`
}

export const isClosedRecallState = (state: RecallState): boolean =>
  (CLOSED_RECALL_STATES as readonly string[]).includes(state)

export type RecallWorkBucket = "overdue" | "today" | "next" | "waiting"

/**
 * جای هر پیگیری در میز کار. وضعیت‌های اقدام‌شده جلوتر از سررسیدند: وقتی تماس
 * یا پیام انجام شده، کاربر باید آن ردیف را در «منتظر نتیجه» پیدا کند.
 */
export function recallWorkBucket(
  state: RecallState,
  lastEventKind: RecallEventKind | null,
  daysLeft: number,
  leadDays = RECALL_LEAD_DAYS,
): RecallWorkBucket | null {
  if (isClosedRecallState(state)) return null
  if (state === "open" && lastEventKind) return "waiting"
  if (daysLeft < 0) return "overdue"
  if (daysLeft === 0) return "today"
  return daysLeft <= leadDays ? "next" : null
}

/**
 * پنجره هفتهٔ ایرانی (شنبه تا شنبه) دربرگیرندهٔ تاریخ داده‌شده.
 * مرزها = نیمه‌شب تهران (`+03:30` ثابت — ایران از ۲۰۲۲ DST ندارد)، نه نیمه‌شب
 * محلی سرور؛ وگرنه سرور UTC سررسیدهای اول شب تهران را به روز/هفته قبل می‌انداخت.
 * ورودی `YYYY-MM-DD` میلادی؛ نامعتبر یعنی `null`.
 */
export function weekWindow(isoDate: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) return null
  // محاسبه روز هفته روی UTC — مستقل از timezone پروسه
  const probe = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(probe.getTime()) || probe.getUTCDate() !== Number(m[3])) return null
  // getUTCDay: شنبه = 6
  probe.setUTCDate(probe.getUTCDate() - ((probe.getUTCDay() + 1) % 7))
  const tehranMidnight = (p: Date) =>
    new Date(
      `${p.getUTCFullYear()}-${String(p.getUTCMonth() + 1).padStart(2, "0")}-${String(p.getUTCDate()).padStart(2, "0")}T00:00:00+03:30`,
    )
  const from = tehranMidnight(probe)
  probe.setUTCDate(probe.getUTCDate() + 7)
  return { from, to: tehranMidnight(probe) }
}

/**
 * پیگیری خودکار برای این خدمت ساخته **نشود**:
 * - لاینی که پیگیری‌اش خاموش است (`recalls_enabled = false`)، یا
 * - مشتریِ لاینِ `owns_clients` وقتی خدمت را **همان** لاین انجام می‌دهد
 *   (کارِ خودِ لاین؛ صفِ پیگیریِ کلینیک/منشی برایش نیست).
 *
 * خدمتِ **لاین دیگر** برای همان مشتری همچنان پیگیری می‌سازد (خدمت کلینیک).
 * لاین بدون `owns_clients` (مثلاً لیزر کلینیک پس از flip) معافیتِ هم‌لاینی ندارد.
 */
export function recallSuppressed(
  line: { recallsEnabled: boolean; ownsClients: boolean },
  patientOriginLineId: string | null,
  serviceLineId: string,
): boolean {
  if (!line.recallsEnabled) return true
  return (
    line.ownsClients &&
    patientOriginLineId !== null &&
    patientOriginLineId === serviceLineId
  )
}
