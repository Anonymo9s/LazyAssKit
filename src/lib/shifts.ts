// منطق خالص شیفت — ساعت شیفت، تعطیلی و سطح شلوغی (تست‌پذیر، جدا از route)
//
// تصمیم مالک (۲۰۲۶-۰۸-۰۹):
// - ساعت شیفت **ثابت** و در `tenants.config` است، نه per-لاین و نه per-ارائه‌دهنده
// - ظرفیت شیفت **سقف نیست**؛ فقط نشانگر خلوت/متوسط/شلوغ است و هیچ ثبتی را مسدود نمی‌کند
// - تعطیلات در همان `tenants.config` است (روزهای هفتگی بعلاوهٔ تاریخ‌های خاص)
import { occupiesSlot, type AppointmentStatus } from "./appointment"
import { tehranMidnight } from "./date"

/**
 * کلید شیفت. **رشتهٔ آزاد** است، نه اتحادِ دو مقدار: ستون
 * `shift_assignments.shift_key` از اول `text` بوده و `shiftScheduleSchema` هم
 * هر رشته‌ای را می‌پذیرد، پس تنگ‌کردنش در تایپ فقط یک دروغِ راحت بود که
 * افزودنِ شیفت سوم را غیرممکن نشان می‌داد. `morning`/`evening` حالا فقط
 * کلیدهای **پیش‌فرض**اند، نه تنها کلیدهای ممکن.
 */
export type ShiftKey = string

/**
 * فقط این نوع ارائه‌دهنده برنامهٔ شیفت دارد (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
 * تکنسین و واحد بیرون‌اند. مقدارش با `providers.type` در دیتابیس یکی است.
 */
export const ROSTER_PROVIDER_TYPE = "پزشک"
export type LoadLevel = "quiet" | "normal" | "busy"

export type ShiftDef = {
  key: ShiftKey
  label: string
  /** ساعت دیواری تهران، `HH:mm` */
  from: string
  to: string
}

export type ClinicSchedule = {
  shifts: ShiftDef[]
  /** روزهای هفتگی تعطیل با شمارهٔ `Date.getDay()` — یکشنبه صفر، جمعه پنج */
  closedWeekdays: number[]
  /** تعطیلی‌های خاص، `YYYY-MM-DD` میلادی (همان قالب بقیهٔ هسته) */
  closedDates: string[]
  /**
   * نمایش شلوغی. `quiet`/`busy` رنگ نوار را تعیین می‌کنند و `reference` مخرجِ
   * `۷/۱۲` و طول نوار است. **هیچ‌کدام سقف نیستند** — خود طرح `1c` روی یک شیفت
   * `۱۸/۱۲` دارد، یعنی ردشدن از مخرج عمدی و مجاز است.
   */
  load: { quiet: number; busy: number; reference: number }
}

export const DEFAULT_SCHEDULE: ClinicSchedule = {
  shifts: [
    { key: "morning", label: "صبح", from: "09:00", to: "15:00" },
    { key: "evening", label: "عصر", from: "15:00", to: "21:00" },
  ],
  closedWeekdays: [5], // جمعه
  closedDates: [],
  load: { quiet: 3, busy: 8, reference: 12 },
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

function posInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null
}

/**
 * `tenants.config` را به برنامهٔ کلینیک تبدیل می‌کند. هر بخشِ غایب یا خراب
 * به پیش‌فرض برمی‌گردد — پیکربندی ناقص نباید تقویم را از کار بیندازد.
 */
export function parseSchedule(config: unknown): ClinicSchedule {
  const raw = (config ?? {}) as Record<string, unknown>

  /**
   * شیفت‌ها از **خودِ پیکربندی** می‌آیند، نه از نگاشت روی دو کلیدِ پیش‌فرض.
   * پیش‌تر روی `DEFAULT_SCHEDULE.shifts` نگاشت می‌شد، پس هر کلید سومی بی‌صدا
   * می‌افتاد و کلینیکِ سه‌شیفته اصلاً قابل پیکربندی نبود.
   *
   * هر ردیفِ خراب (بی‌کلید، ساعتِ بدشکل، بازهٔ وارونه) **کنار گذاشته می‌شود**؛
   * اگر چیزی نماند، کلِ پیش‌فرض برمی‌گردد — همان قاعدهٔ همیشگی: پیکربندی ناقص
   * نباید تقویم را از کار بیندازد. کلیدِ تکراری هم اولین نسخه‌اش می‌ماند، وگرنه
   * `shift_assignments` به دو ستون می‌خورد.
   */
  const rawShifts = Array.isArray(raw.shifts) ? raw.shifts : []
  const seen = new Set<string>()
  const parsed = rawShifts.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return []
    const row = entry as Record<string, unknown>
    const key = str(row.key)?.trim()
    const from = str(row.from)
    const to = str(row.to)
    if (!key || seen.has(key)) return []
    if (!from || !to || !HHMM.test(from) || !HHMM.test(to) || from >= to) return []
    seen.add(key)
    const fallback = DEFAULT_SCHEDULE.shifts.find((s) => s.key === key)
    return [{ key, label: str(row.label) ?? fallback?.label ?? key, from, to }]
  })
  const shifts = parsed.length > 0 ? parsed : DEFAULT_SCHEDULE.shifts

  // آرایهٔ خراب (`["5"]` رشته‌ای یا `[7]`) بعد از `filter` خالی می‌شود و کلینیک
  // را جمعه‌ها باز می‌کرد. خالی‌شدنِ یک ورودی غیرخالی یعنی خرابی، پس پیش‌فرض
  // برمی‌گردد — همان قاعدهٔ «پیکربندی خراب بی‌صدا به پیش‌فرض برمی‌گردد».
  // آرایهٔ **عمداً خالی** (`[]`) یعنی «هیچ روزی تعطیل نیست» و محترم است.
  const rawWeekdays = Array.isArray(raw.closed_weekdays) ? raw.closed_weekdays : null
  const validWeekdays = (rawWeekdays ?? []).filter(
    (d): d is number => posInt(d) !== null && (d as number) <= 6,
  )
  const closedWeekdays =
    rawWeekdays === null || (rawWeekdays.length > 0 && validWeekdays.length === 0)
      ? DEFAULT_SCHEDULE.closedWeekdays
      : validWeekdays

  const closedDates = Array.isArray(raw.closed_dates)
    ? raw.closed_dates.filter((d): d is string => str(d) !== null && ISO_DATE.test(d as string))
    : DEFAULT_SCHEDULE.closedDates

  const rawLoad = (raw.load ?? {}) as Record<string, unknown>
  const quiet = posInt(rawLoad.quiet) ?? DEFAULT_SCHEDULE.load.quiet
  const busy = posInt(rawLoad.busy) ?? DEFAULT_SCHEDULE.load.busy
  // مخرج صفر هم تقسیم را می‌شکند هم `۷/۰` بی‌معنی نشان می‌داد
  const rawReference = posInt(rawLoad.reference)
  const reference = rawReference && rawReference > 0 ? rawReference : DEFAULT_SCHEDULE.load.reference

  return {
    // به ترتیب ساعت شروع: `shiftIndexOf` و ردیف‌های نقشهٔ حرارتی روی همین ترتیب
    // حساب می‌کنند، و پیکربندی می‌تواند «صبح» را بعد از «عصر» بگذارد
    shifts: [...shifts].sort((a, b) => a.from.localeCompare(b.from)),
    closedWeekdays,
    closedDates,
    // مرز وارونه سطح «متوسط» را ناممکن می‌کرد
    load: busy > quiet ? { quiet, busy, reference } : { ...DEFAULT_SCHEDULE.load, reference },
  }
}

/**
 * ساعت را به سطلِ شیفت می‌رساند: **آخرین** شیفتی که شروعش از این ساعت جلوتر
 * نیست. ساعت‌های بیرون از هر شیفت (مثلاً ۰۷:۰۰ یا ۲۲:۰۰) به نزدیک‌ترین شیفت
 * می‌چسبند تا هیچ نوبتی بی‌صدا از نقشهٔ حرارتی نیفتد.
 *
 * جای مرزِ hardcodeشدهٔ `hour >= ۱۵` را می‌گیرد، پس **ساعتِ** شیفت‌ها از
 * `tenants.config` خوانده می‌شود — و از `v1.21` **شمارشان** هم: `parseSchedule`
 * دیگر روی دو کلید ثابت نگاشت نمی‌کند و هر تعداد شیفت را برمی‌گرداند.
 */
export function shiftIndexOf(startHours: number[], hour: number): number {
  let index = 0
  for (let i = 0; i < startHours.length; i++) if (hour >= startHours[i]!) index = i
  return index
}

/** آیا این روزِ میلادی (`YYYY-MM-DD`) تعطیل است؟ */
export function isClosed(isoDate: string, schedule: ClinicSchedule): boolean {
  if (schedule.closedDates.includes(isoDate)) return true
  // روزِ هفته از نیمه‌شب تهران خوانده می‌شود، نه از timezone سرور
  const weekday = new Date(`${isoDate}T12:00:00+03:30`).getUTCDay()
  return schedule.closedWeekdays.includes(weekday)
}

/** بازهٔ `[from, to)` یک شیفت روی یک روز — لحظه‌های قطعی `UTC` */
export function shiftWindow(isoDate: string, shift: ShiftDef): { from: Date; to: Date } {
  const at = (hhmm: string) => new Date(tehranMidnight(isoDate).getTime() + minutesOf(hhmm) * 60_000)
  return { from: at(shift.from), to: at(shift.to) }
}

function minutesOf(hhmm: string): number {
  const m = HHMM.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0
}

/**
 * سطح شلوغی از شمار نوبت‌ها. **سقف نیست** — ثبت نوبت هرگز به این عدد نمی‌خورد
 * (تصمیم مالک). تنها گارد واقعی، تداخل ارائه‌دهنده است.
 */
export function loadLevel(count: number, load: ClinicSchedule["load"]): LoadLevel {
  if (count >= load.busy) return "busy"
  if (count <= load.quiet) return "quiet"
  return "normal"
}

/**
 * ساعت‌های شروع ممکن در یک شیفت برای نوبتی به طول `stepMin` — `["09:00", …]`.
 * نوبتی که **پایانش** از شیفت بیرون بزند اسلات نمی‌شود: با شیفت `09:00`–`15:00`
 * و مدت ۵۰ دقیقه، `14:50` جا نمی‌شود چون تا `15:40` یعنی وسط شیفت عصر می‌رفت
 * و کارت شلوغی صبح آن را می‌شمرد.
 */
export function shiftSlots(shift: ShiftDef, stepMin: number): string[] {
  const start = minutesOf(shift.from)
  const end = minutesOf(shift.to)
  const step = Math.max(1, Math.floor(stepMin))
  const pad = (n: number) => String(n).padStart(2, "0")
  const out: string[] = []
  for (let m = start; m + step <= end; m += step) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`)
  return out
}

/** هفتهٔ هفت‌روزه از شنبه‌ی داده‌شده — فهرست `YYYY-MM-DD` میلادی */
export function weekDates(saturdayIso: string): string[] {
  const base = tehranMidnight(saturdayIso)
  return Array.from({ length: 7 }, (_, i) =>
    new Date(base.getTime() + i * 86_400_000 + 12 * 3_600_000).toISOString().slice(0, 10),
  )
}

// ── در دسترس‌بودن هفته ────────────────────────────────────────────────────────

export type BookedSlot = {
  /** `null` یعنی ردیفِ خارج از دسترسِ این کاربر — اقدامی روی آن ممکن نیست */
  id?: string | null
  startsAt: string
  endsAt: string
  providerId: string | null
  providerName: string | null
  /** `null` یعنی این کاربر اجازهٔ دیدن نام بیمار این نوبت را ندارد («رزرو») */
  patientName?: string | null
  serviceName?: string | null
  /**
   * طرح `3b` ردیف لغوشده و غیبت را هم در فهرست ساعت نشان می‌دهد، پس اینجا
   * می‌آیند ولی **شمرده نمی‌شوند و جا را نمی‌بندند**. نیامدنِ این فیلد یعنی
   * ردیفِ اشغال‌کننده (سازگاری با فراخوان‌های قدیمی).
   */
  status?: AppointmentStatus
  /** علت لغو/غیبت (v1.32) — فقط روی ردیف کم‌رنگ نمایش داده می‌شود */
  cancelReason?: string | null
  /** Open deposit hold for badge (wallet custom or prepaid) */
  depositAmount?: number | null
}

/** یک خانهٔ برنامهٔ شیفت هفتگی */
export type RosterEntry = { providerName: string; weekday: number; shiftKey: string }

export type ShiftAvailability = {
  key: ShiftKey
  label: string
  from: string
  to: string
  count: number
  load: LoadLevel
  /** مخرج نمایشی `۷/۱۲` و طول نوار — سقف نیست، `count` می‌تواند از آن رد شود */
  reference: number
  /**
   * پزشک‌هایی که طبق **برنامهٔ شیفت** این روز و این شیفت سر کار هستند.
   * عمداً «چه کسی نوبت دارد» نیست — کارت باید روی هفتهٔ خالی هم پر باشد.
   */
  providers: string[]
  booked: BookedSlot[]
}

export type DayAvailability = {
  date: string
  closed: boolean
  shifts: ShiftAvailability[]
}

/**
 * نوبت‌های یک هفته را به شبکهٔ روز×شیفت تبدیل می‌کند. نوبتی که در هیچ شیفتی
 * نیفتد (مثلاً ساعت هفت صبح) در هیچ شماری نمی‌آید — شمارش فقط نشانگر شلوغی
 * است، پس گم‌شدنش خطای مالی نمی‌سازد. مبنای عضویت **شروع** نوبت است، مثل
 * `reports/occupancy`.
 */
export function buildAvailability(
  saturdayIso: string,
  schedule: ClinicSchedule,
  booked: BookedSlot[],
  roster: RosterEntry[] = [],
): DayAvailability[] {
  return weekDates(saturdayIso).map((date) => {
    // روز هفته از ظهرِ تهران خوانده می‌شود تا مرز نیمه‌شب جابه‌جایش نکند
    const weekday = new Date(`${date}T12:00:00+03:30`).getUTCDay()
    return {
      date,
      closed: isClosed(date, schedule),
      shifts: schedule.shifts.map((shift) => {
        const w = shiftWindow(date, shift)
        const inShift = booked.filter((b) => {
          const t = new Date(b.startsAt).getTime()
          return t >= w.from.getTime() && t < w.to.getTime()
        })
        // ردیف لغوشده و غیبت **نمایش داده می‌شوند** ولی در شمار شلوغی نمی‌آیند
        const count = inShift.filter((b) => !b.status || occupiesSlot(b.status)).length
        return {
          key: shift.key,
          label: shift.label,
          from: shift.from,
          to: shift.to,
          count,
          load: loadLevel(count, schedule.load),
          reference: schedule.load.reference,
          providers: roster
            .filter((r) => r.weekday === weekday && r.shiftKey === shift.key)
            .map((r) => r.providerName),
          booked: inShift,
        }
      }),
    }
  })
}
