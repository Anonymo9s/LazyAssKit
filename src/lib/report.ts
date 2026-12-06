// منطق خالص گزارش‌های بیرونی (CONTRACTS §3، scope=reports_ro) — تست‌پذیر، جدا از route.
import { tehranMidnight } from "./date"
import { jalaliPeriodOf, periodWindow } from "./settlement"

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

/** سقف بازه — بدون آن یک `from`/`to` ده‌ساله کل جدول را می‌خواند */
export const MAX_REPORT_DAYS = 366

export type ReportWindow =
  | { ok: true; from: Date; to: Date }
  | { ok: false; error: string }

/** همان تجزیه‌ای که هر پنج مسیر گزارش لازم دارند */
export function windowFromRequest(request: Request): ReportWindow {
  const params = new URL(request.url).searchParams
  return reportWindow(params.get("from"), params.get("to"))
}

/**
 * بازهٔ گزارش از `from`/`to` میلادیِ `YYYY-MM-DD`.
 * مرزها نیمه‌شب تهران‌اند و `to` **روزِ شمول** است (بازهٔ برگشتی نیم‌باز `[from, to)`).
 * هیچ‌کدام نیامد یعنی ماه شمسی جاری — همان دورهٔ تسویه، تا گزارش‌ها با هم بخوانند.
 */
export function reportWindow(
  from: string | null,
  to: string | null,
  now: Date = new Date(),
): ReportWindow {
  if (!from && !to) {
    const window = periodWindow(jalaliPeriodOf(now))
    return window ? { ok: true, ...window } : { ok: false, error: "دورهٔ جاری نامعتبر است" }
  }
  if (!from || !to) return { ok: false, error: "هر دو پارامتر from و to لازم است" }
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to)) {
    return { ok: false, error: "تاریخ باید به شکل YYYY-MM-DD باشد" }
  }

  const start = tehranMidnight(from)
  const lastDay = tehranMidnight(to)
  if (Number.isNaN(start.getTime()) || Number.isNaN(lastDay.getTime())) {
    return { ok: false, error: "تاریخ نامعتبر است" }
  }
  // ایران DST ندارد، پس یک روز همیشه دقیقاً ۲۴ ساعت است
  const end = new Date(lastDay.getTime() + DAY_MS)
  if (end.getTime() <= start.getTime()) return { ok: false, error: "پایان بازه باید بعد از شروع باشد" }
  if (end.getTime() - start.getTime() > MAX_REPORT_DAYS * DAY_MS) {
    return { ok: false, error: `بازه نمی‌تواند بیش از ${MAX_REPORT_DAYS} روز باشد` }
  }
  return { ok: true, from: start, to: end }
}
