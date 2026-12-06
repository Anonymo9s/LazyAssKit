/**
 * Client-safe cash-day window helpers (ص0). No DB / pg imports — safe for
 * `"use client"` modules like cash-view.
 */

/** `YYYY-MM-DD` به‌علاوهٔ چند روز — ظهر UTC تا مرز روز نلغزد */
export function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * پنجرهٔ میز صندوق (ص0، تصمیم مالک): منشی می‌تواند روزِ بسته را باز کند و
 * پرداختِ دیرهنگام ثبت کند از `today - DESK_CASH_LOOKBACK_DAYS` تا امروز
 * (شامل هر دو سر). قدیمی‌تر فقط مدیر.
 */
export const DESK_CASH_LOOKBACK_DAYS = 7

/** کفِ پنجرهٔ منشی برای روزِ تهرانِ `today` */
export function deskCashWindowFloor(today: string): string {
  return addDays(today, -DESK_CASH_LOOKBACK_DAYS)
}

/** آیا `day` داخل پنجرهٔ منشی نسبت به `today` است (هر دو `YYYY-MM-DD` تهران) */
export function isWithinDeskCashWindow(day: string, today: string): boolean {
  return day <= today && day >= deskCashWindowFloor(today)
}

/**
 * پیش‌پرداختِ کشوی صندوق (ص0، تصمیم مالک): فقط وضعیت `canceled` از جمع کنار
 * می‌رود. booked/confirmed/arrived/in_visit/done/no_show/expired می‌مانند —
 * بیعانهٔ گرفته‌شده تا وقتی لغو نشده در کشوی همان روزِ نوبت است.
 *
 * ص2 payment-rail: وقتی بیعانه روی ردیف `payments` (reference deposit:) نشسته،
 * ستون `prepaid_amount` دیگر به کشو اضافه نمی‌شود تا دوباره‌شماری نشود.
 */
export function prepaidForTill(
  rows: ReadonlyArray<{
    status: string
    prepaidAmount: number
    hasDepositPayment?: boolean
  }>,
): number {
  return rows.reduce((sum, r) => {
    if (r.status === "canceled") return sum
    if (r.hasDepositPayment) return sum
    return sum + r.prepaidAmount
  }, 0)
}
