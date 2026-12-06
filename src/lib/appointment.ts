/**
 * نوبتِ **قطعی** فقط داخل لاین خودِ کاربر (تصمیم مالک ۲۰۲۶-۰۸-۱۶).
 *
 * پیام راهِ درست را می‌گوید تا بن‌بست نشود. مشترکِ `POST /appointments` و
 * `PATCH /appointments/[id]` است: بستنِ فقط یکی‌شان یعنی هیچ‌کدام — با دو
 * درخواست (اول بدونِ ارائه‌دهنده، بعد `PATCH` روی `providerId`) همان تقویمِ
 * لاینِ دیگر اشغال می‌شد.
 */
export const CROSS_LINE_ERROR =
  "برای لاین دیگر نوبت قطعی نمی‌توانید بگذارید — نام و شماره را برای پیگیری منشی ثبت کنید"

// منطق خالص نوبت‌دهی — پنجرهٔ روز و قاعدهٔ اشغال جا (تست‌پذیر، جدا از route)
import { tehranIsoDate, tehranMidnight } from "./date"

export type AppointmentStatus =
  | "booked"
  | "confirmed"
  | "done"
  | "no_show"
  | "canceled"
  /** رسیده و در صف پذیرش است (ویزیت زندهٔ طرح `4b`) */
  | "arrived"
  /** پذیرش فرستادش داخل؛ پزشک مشغول اوست (طرح `4a`) */
  | "in_visit"
  /**
   * منقضی — پاکسازی عملیاتی نوبت‌های بازِ قدیمی (LAZ-68 / v2.07).
   * غیبت/لغو نیست: نرخ لغو و غیبت را آلوده نمی‌کند و پیگیری `rebook` نمی‌سازد.
   */
  | "expired"

/**
 * فقط این وضعیت‌ها جای اتاق/ارائه‌دهنده را اشغال می‌کنند.
 * تصمیم مالک (2026-08-08): نوبت لغوشده و غیبت، بازه را آزاد می‌کنند.
 * دو وضعیت ویزیت زنده هم جا را اشغال می‌کنند — بیمار عملاً همان‌جاست.
 * `expired` هم آزاد می‌کند (غیرقابل‌صورتحساب، فقط بایگانی وضعیت).
 */
export const OCCUPYING_STATUSES = [
  "booked",
  "confirmed",
  "arrived",
  "in_visit",
  "done",
] as const satisfies AppointmentStatus[]

export function occupiesSlot(status: AppointmentStatus): boolean {
  return (OCCUPYING_STATUSES as readonly AppointmentStatus[]).includes(status)
}

/**
 * لغو و غیبت واقعی — مخرج KPI «نوبت‌های ازدست‌رفته».
 * `expired` عمداً اینجاست نیست (پاکسازی عملیاتی ≠ کنسلی مراجع).
 */
export const LOST_RATE_STATUSES = ["canceled", "no_show"] as const satisfies readonly AppointmentStatus[]

export function isLostRateStatus(status: AppointmentStatus): boolean {
  return (LOST_RATE_STATUSES as readonly string[]).includes(status)
}

/**
 * فقط این دو وضعیت پیگیری `rebook` می‌سازند (`PATCH /appointments/:id`).
 * `expired` عمداً بیرون است تا صف پیگیری با پاکسازی آلوده نشود.
 */
export const REBOOK_RECALL_STATUSES = ["canceled", "no_show"] as const satisfies readonly AppointmentStatus[]

export function triggersRebookRecall(status: AppointmentStatus): boolean {
  return (REBOOK_RECALL_STATUSES as readonly string[]).includes(status)
}

/** وضعیت‌های پایانی — جابه‌جایی زمان / اقدام صف ندارند */
export const TERMINAL_APPOINTMENT_STATUSES = [
  "done",
  "no_show",
  "canceled",
  "expired",
] as const satisfies readonly AppointmentStatus[]

export function isTerminalAppointmentStatus(status: AppointmentStatus): boolean {
  return (TERMINAL_APPOINTMENT_STATUSES as readonly string[]).includes(status)
}

/**
 * گذارهای مجاز وضعیت نوبت — مثل موتور recall، قاعده سمت سرور اجرا می‌شود نه فقط در UI.
 * جلو رفتن مجاز است، برگشت از وضعیت پایانی نه (`done` دوباره `booked` نمی‌شود).
 */
export const NEXT: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  // «رسید» دکمهٔ جدا ندارد (تصمیم مالک ۲۰۲۶-۰۸-۱۱): مراجع سر ساعتش رسیده فرض
  // می‌شود و مستقیم فرستاده می‌شود داخل، پس گذار مستقیم به `in_visit` هم مجاز است
  booked: ["confirmed", "arrived", "in_visit", "done", "no_show", "canceled", "expired"],
  confirmed: ["arrived", "in_visit", "done", "no_show", "canceled", "expired"],
  // «فرستادم داخل» تنها گذار عادیِ صف است؛ غیبت و لغو هم ممکن‌اند چون مراجع
  // ممکن است سر نوبتش برود
  arrived: ["in_visit", "done", "no_show", "canceled", "expired"],
  // پایان ویزیت یعنی `done`؛ برگشت به صف نداریم. `expired` برای جامانده‌های
  // عملیاتی (نه غیبت وسط ویزیت زندهٔ امروز)
  in_visit: ["done", "canceled", "expired"],
  done: [],
  no_show: [],
  canceled: [],
  expired: [],
}

export function canTransitionAppointment(from: AppointmentStatus, to: AppointmentStatus): boolean {
  // ماندن روی همان وضعیت بی‌اثر است، نه خطا (ویرایش زمان بدون تغییر وضعیت)
  return from === to || (NEXT[from]?.includes(to) ?? false)
}

/** سقف طول یک نوبت — اشتباه تایپی تاریخ وگرنه اتاق را ماه‌ها قفل می‌کند */
export const MAX_APPOINTMENT_MS = 12 * 3_600_000

const pad = (n: number) => String(n).padStart(2, "0")
const utcIsoDate = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/**
 * پنجرهٔ یک روز تقویمی به مرز نیمه‌شب تهران (نه نیمه‌شب محلی سرور — سرور UTC
 * نوبت‌های اول شب تهران را به روز قبل می‌انداخت). ورودی `YYYY-MM-DD` میلادی؛
 * نامعتبر یعنی `null`.
 */
export function dayWindow(isoDate: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) return null
  // اعتبارسنجی روی UTC — مستقل از timezone پروسه
  const probe = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (Number.isNaN(probe.getTime()) || probe.getUTCDate() !== Number(m[3])) return null
  const from = tehranMidnight(isoDate)
  probe.setUTCDate(probe.getUTCDate() + 1)
  const to = tehranMidnight(utcIsoDate(probe))
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null
  return { from, to }
}

/**
 * روزی که منشی امروز برایش تماس یادآوری می‌گیرد (۲۰۲۶-۰۹-۳۰): فردا؛ و چون
 * جمعه تعطیل است، پنج‌شنبه نوبت‌های **شنبه** را می‌آورد. مبنا روزِ تهران.
 */
export function reminderCallDay(now: Date = new Date()): string {
  let day = new Date(now.getTime() + 86_400_000)
  // روزِ هفتهٔ تهران: ۳:۳۰ ساعت جلوتر از UTC؛ جمعه = ۵
  if (new Date(day.getTime() + 3.5 * 3_600_000).getUTCDay() === 5) {
    day = new Date(day.getTime() + 86_400_000)
  }
  return tehranIsoDate(day)
}

/** برچسب دکمه/توست: «شنبه» وقتی از جمعه می‌پریم، وگرنه «فردا». */
export function reminderCallDayLabel(now: Date = new Date()): "فردا" | "شنبه" {
  const calendarTomorrow = tehranIsoDate(new Date(now.getTime() + 86_400_000))
  return reminderCallDay(now) === calendarTomorrow ? "فردا" : "شنبه"
}
