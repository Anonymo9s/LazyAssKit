import { format, parse, isValid } from "date-fns-jalali"
import { faIR } from "date-fns-jalali/locale"
import { toLatinDigits, toPersianDigits } from "./digits"

// Storage is always UTC ISO; Jalali is display-only (see CONTRACTS).
const DEFAULT_FORMAT = "yyyy/MM/dd"
const LONG_FORMAT = "d MMMM yyyy"

/**
 * اجزای دیواری تهران یک لحظه (`+03:30` ثابت؛ ایران از ۲۰۲۲ DST ندارد).
 * پایهٔ قالب‌بندی شمسیِ مستقل از timezone اجراکننده.
 */
function tehranWallParts(at: Date) {
  const shifted = new Date(at.getTime() + 3.5 * 3_600_000)
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
    hh: shifted.getUTCHours(),
    mm: shifted.getUTCMinutes(),
    ss: shifted.getUTCSeconds(),
    ms: shifted.getUTCMilliseconds(),
  }
}

/**
 * `Date` محلی با همان اجزای دیوار تهران — ورودیِ `format` از date-fns-jalali.
 * بدون این، سرورِ `UTC` بین ۲۰:۳۰ و نیمه‌شب تهران یک روز عقب می‌ماند.
 */
function tehranWallDate(at: Date): Date {
  const p = tehranWallParts(at)
  return new Date(p.y, p.m, p.d, p.hh, p.mm, p.ss, p.ms)
}

/**
 * قالب‌بندی شمسی به وقت تهران — مستقل از timezone مرورگر/سرور.
 *
 * ورودی را **همان لحظهٔ UTC** بده (`new Date()` / ISO ذخیره‌شده). دیگر
 * `formatJalali(tehranNow(...))` نکن: `tehranNow` خودش شیفت می‌دهد و دوبار
 * شیفت نزدیک نیمه‌شب روز را جلو می‌اندازد.
 */
export function formatJalali(date: Date | string, fmt: string = DEFAULT_FORMAT): string {
  const d = typeof date === "string" ? new Date(date) : date
  // تاریخ نامعتبر نباید render را بشکند
  if (!isValid(d)) return ""
  return toPersianDigits(format(tehranWallDate(d), fmt, { locale: faIR }))
}

export function formatJalaliLong(date: Date | string): string {
  return formatJalali(date, LONG_FORMAT)
}

/**
 * نمایش شمسی یک روزِ تقویمی `YYYY-MM-DD` (ظهر تهران — بدون لغزش timezone).
 * برای برچسب صندوق/نوار روز؛ نه برای timestamp کامل.
 */
export function formatJalaliDay(isoDate: string, fmt: string = DEFAULT_FORMAT): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return ""
  const instant = new Date(`${isoDate}T12:00:00+03:30`)
  // `2026-11-31` را Date به ۱ دسامبر می‌غلتاند — روزِ برگشتی باید همان ورودی باشد
  if (!isValid(instant) || tehranIsoDate(instant) !== isoDate) return ""
  return formatJalali(instant, fmt)
}

export function formatJalaliDayLong(isoDate: string): string {
  return formatJalaliDay(isoDate, LONG_FORMAT)
}

/**
 * مدت به فارسی. تا یک‌ساعت‌ونیم دقیقه خوانا است، بالاتر «۴۴۷ دقیقه» خوانده
 * نمی‌شود — پس ساعت. واحد داخل رشته می‌آید تا در جملهٔ راست‌به‌چپ نشکند.
 */
export function formatMinutes(min: number): string {
  if (min < 90) return `${toPersianDigits(String(Math.max(0, min)))} دقیقه`
  // `floor` تنها، `۱۱۹` دقیقه را «۱ ساعت» می‌خواند و ۵۹ دقیقهٔ انتظار را می‌بلعد
  const hours = Math.floor(min / 60)
  const rest = min % 60
  const head = `${toPersianDigits(String(hours))} ساعت`
  return rest ? `${head} و ${toPersianDigits(String(rest))} دقیقه` : head
}

export function parseJalali(input: string): Date | null {
  const normalized = toLatinDigits(input.trim())
  const parsed = parse(normalized, DEFAULT_FORMAT, new Date(), { locale: faIR })
  return isValid(parsed) ? parsed : null
}

/**
 * تاریخ شمسیِ تایپ‌شده به `YYYY-MM-DD` میلادی. هر شکلی که کاربر می‌نویسد:
 * ارقام فارسی یا انگلیسی، جداکنندهٔ `/` `-` `.` یا فاصله، بدون صفرِ پیشوند
 * (`1405/6/1`)، حتی `14050601`. `null` یعنی خواندنی نبود. (v1.83 — مالک گزارش
 * داد فیلدِ بازهٔ دلخواه «چیزی نمی‌آورد»؛ علتش قالبِ سخت‌گیرِ `yyyy/MM/dd` بود.)
 */
export function jalaliTextToIso(text: string): string | null {
  const digits = toLatinDigits(text).replace(/[^0-9]+/g, " ").trim()
  let parts = digits ? digits.split(" ") : []
  if (parts.length === 1 && parts[0].length === 8) parts = [parts[0].slice(0, 4), parts[0].slice(4, 6), parts[0].slice(6, 8)]
  if (parts.length !== 3) return null
  const [y, m, d] = parts
  if (y.length !== 4) return null
  const parsed = parseJalali(`${y}/${m.padStart(2, "0")}/${d.padStart(2, "0")}`)
  return parsed ? toIsoDateOnly(parsed) : null
}

export function toUtcIso(date: Date): string {
  return date.toISOString()
}

/** تاریخ محلی را به `YYYY-MM-DD` میلادی تبدیل می‌کند (بدون جابه‌جایی timezone) */
export function toIsoDateOnly(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** اجزای زمانِ دیواری تهران به شکل ISO (`+03:30` ثابت) — پایهٔ دو helper زیر */
const tehranWallIso = (at: Date | string) =>
  new Date(new Date(at).getTime() + 3.5 * 3_600_000).toISOString()

/** `YYYY-MM-DD` روزِ تهرانِ یک لحظه — دسته‌بندی روزها مستقل از timezone مرورگر */
export function tehranIsoDate(at: Date | string): string {
  return tehranWallIso(at).slice(0, 10)
}

/**
 * «الان» به وقت تهران، به شکل `Date`ی که اجزای **محلی**اش ساعت دیواری تهران‌اند.
 *
 * برای `saturdayOf` / `getDate()` / سن — نه برای `formatJalali` (آن خودش تهران
 * را می‌فهمد؛ دوبار شیفت نده). لحظهٔ ذخیره‌شدنی همان `new Date()` است.
 */
// امضا عمداً رشته نمی‌گیرد: رشتهٔ خراب اینجا `RangeError` می‌شد، در حالی که بقیهٔ
// این فایل روی ورودی بد `""`/`null` برمی‌گرداند. `Date` هم تنها چیزی است که
// صداکننده‌ها دارند.
export function tehranNow(at: Date = new Date()): Date {
  // بدون `Z` یعنی «محلی» — همان اجزای تهران، مستقل از timezone اجراکننده
  return new Date(tehranWallIso(at).slice(0, -1))
}

/**
 * سن از تاریخ تولد (`YYYY-MM-DD` میلادی). `null` یعنی تاریخ تولد نداریم یا
 * خراب است — صفر برنمی‌گردد، چون «نوزاد» و «نمی‌دانیم» یکی نیستند.
 * مبنا امروزِ تهران است، نه امروزِ سرور.
 */
export function ageFromBirthDate(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null
  const born = fromIsoDateOnly(birthDate.slice(0, 10))
  if (!born) return null
  const today = tehranNow()
  let age = today.getFullYear() - born.getFullYear()
  // هنوز امسال تولدش نرسیده؟ یک سال کمتر
  const beforeBirthday =
    today.getMonth() < born.getMonth() ||
    (today.getMonth() === born.getMonth() && today.getDate() < born.getDate())
  if (beforeBirthday) age -= 1
  return age >= 0 && age < 150 ? age : null
}

/** ساعت `HH:mm` تهرانِ یک لحظه با ارقام لاتین — مقدار اولیه `input[type=time]` */
export function tehranTimeOfDay(at: Date | string): string {
  return tehranWallIso(at).slice(11, 16)
}

/** ساعت `HH:mm` تهرانِ یک لحظه، با ارقام فارسی — برای نمایش */
export function formatTehranTime(at: Date | string): string {
  return toPersianDigits(tehranTimeOfDay(at))
}

/** نیمه‌شب تهران روزِ `YYYY-MM-DD` میلادی — `+03:30` ثابت (ایران از ۲۰۲۲ DST ندارد) */
export function tehranMidnight(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00+03:30`)
}

/**
 * تاریخِ تقویم بعلاوهٔ ساعتِ `HH:mm` را به یک لحظهٔ قطعی تبدیل می‌کند —
 * ساعت **همیشه** تهران خوانده می‌شود، نه timezone مرورگر؛ وگرنه روی مرورگر
 * غیرتهرانی ساعت ورودی با ساعت نمایش‌داده‌شده و با مرز روزِ سرور نمی‌خواند.
 * ورودی نامعتبر یعنی `null` (فراخوان باید خطا بدهد، نه اینکه بی‌صدا نیمه‌شب ثبت کند).
 */
export function tehranOffsetIso(date: Date, time: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(toLatinDigits(time).trim())
  if (!m) return null
  const [h, min] = [Number(m[1]), Number(m[2])]
  if (h > 23 || min > 59) return null
  const pad = (n: number) => String(n).padStart(2, "0")
  const value = `${toIsoDateOnly(date)}T${pad(h)}:${pad(min)}:00+03:30`
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? null : value
}

export function tehranInstant(date: Date, time: string): Date | null {
  const value = tehranOffsetIso(date, time)
  if (!value) return null
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? null : instant
}

/**
 * سری روزانه بدون حفره — روزهای بی‌ردیف **صفر** می‌شوند، نه غایب.
 *
 * کوئری `group by day` فقط روزهایی را برمی‌گرداند که ردیف دارند، و نمودار
 * نقطه‌ها را با فاصلهٔ **یکنواخت** می‌کشد. یعنی بدون پرکردن، محور افقی دیگر
 * زمان نیست: یک روزِ خالی بی‌صدا از نمودار می‌افتد و شیب دو روزِ کناری‌اش دروغ
 * می‌شود. هر دو داشبورد (`dashboard` و `marketing-dashboard`) از همین می‌گذرند.
 */
export function fillDailySeries(
  rows: { day: string; net: number }[],
  from: Date,
  days: number,
  /** روزهای پیش از این لحظه «بازهٔ قبل» شمرده می‌شوند */
  currentFrom: Date,
): { day: string; net: number; previous: boolean }[] {
  const counted = new Map(rows.map((r) => [r.day, r.net]))
  return Array.from({ length: days }, (_, i) => {
    const day = tehranIsoDate(new Date(from.getTime() + i * 86_400_000))
    return {
      day,
      net: counted.get(day) ?? 0,
      previous: new Date(`${day}T00:00:00+03:30`).getTime() < currentFrom.getTime(),
    }
  })
}

/** شنبهٔ هفتهٔ دربرگیرندهٔ تاریخ — هفتهٔ ایرانی (مبنای ناوبری هفتگی) */
export function saturdayOf(date: Date): Date {
  const s = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  s.setDate(s.getDate() - ((s.getDay() + 1) % 7))
  return s
}

/** `YYYY-MM-DD` میلادی را به تاریخ محلی (نیمه‌شب) برمی‌گرداند */
export function fromIsoDateOnly(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return null
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return isValid(date) ? date : null
}
