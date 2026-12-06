// منطق خالص ویزیت زنده و صندوق روز (تست‌پذیر، جدا از route).
//
// تصمیم مالک ۲۰۲۶-۰۸-۱۰ (طرح V2، `4a`/`4b`/`8b`):
// - «باقی‌مانده» هرگز ستون نیست، همیشه از سه چیز مشتق می‌شود: مبلغ خدمت‌های
//   همان ویزیت، پیش‌پرداخت نوبت، و ردیف‌های `payments`
// - بستن روز تا وقتی یک ریال باقی‌مانده هست ممنوع است (`README §8`)
import type { AppointmentStatus } from "./appointment"
import { isDepositRailReference } from "@/lib/cash-deposit-refs"
import { tehranIsoDate } from "./date"

export type VisitServiceLine = {
  amount: number
  discount: number
  /** پولی که همان لحظهٔ ثبت خدمت گرفته شده (مسیر قدیمی «ثبت خدمت») */
  paidAmount?: number | null
  /**
   * جلسه‌ای از دورهٔ پیش‌خریدشده. پولش هنگام **فروش دوره** گرفته شده، پس نه به
   * بدهی این ویزیت اضافه می‌شود نه به دریافتی امروز — وگرنه صندوق یک بدهی شبح
   * نشان می‌داد که هیچ‌وقت تسویه نمی‌شد.
   */
  fromPackage?: boolean
  /**
   * تأیید پذیرش (v1.15). خدمتی که پزشک ثبت کرده تا تأیید منشی `false` است و
   * نوبت را تسویه‌ناپذیر نگه می‌دارد؛ مبلغش ولی از اول در `total` می‌آید تا پول
   * هیچ‌جا نامرئی نباشد. نیامدنِ فیلد یعنی تأییدشده (رکوردهای پیش از این قاعده).
   */
  confirmed?: boolean
}
/** `refund` (v1.30): استرداد/اصلاح مدیر — از «پول گرفته‌شده» کم می‌شود */
export type VisitPaymentLine = {
  kind: "payment" | "discount" | "refund"
  amount: number
  /** ص2: deposit hold payments are mirrored in prepaidAmount for remaining math */
  reference?: string | null
}

export type VisitTotals = {
  /** جمع خدمت‌های ثبت‌شدهٔ این ویزیت، بعد از تخفیف خودِ خدمت */
  total: number
  /** پول واقعاً گرفته‌شده: پیش‌پرداخت بعلاوهٔ ردیف‌های پرداخت */
  paid: number
  /** تخفیف مدیر — پول جابه‌جا نمی‌کند ولی بدهی را کم می‌کند */
  discount: number
  /** هرگز منفی نمی‌شود؛ اضافه‌دریافت بدهی منفی نیست */
  remaining: number
  /** شمار خدمت‌هایی که پذیرش هنوز تأییدشان نکرده (v1.15) */
  unconfirmed: number
  /** پول تمام **و** همهٔ خدمت‌ها تأیید شده — تنها تعریف «تسویه» */
  settled: boolean
}

/**
 * مبلغ ویزیت و باقی‌ماندهٔ آن. پیش‌پرداخت **پول گرفته‌شده** حساب می‌شود — این
 * تنها جایی است که پیش‌پرداخت به پول وصل می‌شود و عمداً فقط همین‌جاست
 * (`CONTRACTS v1.9`: به تسویهٔ ماهانهٔ ارائه‌دهنده وصل نیست).
 */
export function visitTotals(input: {
  prepaidAmount?: number | null
  services: VisitServiceLine[]
  payments: VisitPaymentLine[]
  /**
   * ص1 cutover: when set, replaces prepaid + record paid + payment/refund sum
   * so the same rial is not triple-counted. Discount lines still come from
   * `payments` (also dual-written to the ledger).
   */
  ledgerPaidNet?: number | null
  /**
   * T-21: absolute rials applied from patient wallet to this visit (no cash row).
   * Callers pass sum of apply entries when wallet flag is ON; ignored when 0/omit.
   */
  walletApplied?: number | null
}): VisitTotals {
  // جلسهٔ دوره پولش قبلاً گرفته شده، پس اصلاً وارد معادلهٔ این ویزیت نمی‌شود
  const payable = input.services.filter((s) => !s.fromPackage)
  const total = payable.reduce((sum, s) => sum + (s.amount - s.discount), 0)
  const prepaid = input.prepaidAmount ?? 0
  // پول گرفته‌شده روی خودِ رکورد خدمت هم پول است — بدون این، مبلغش در `total`
  // می‌آمد ولی پرداختش هیچ‌جا شمرده نمی‌شد و باقی‌ماندهٔ شبح می‌ساخت
  const paidOnRecords = payable.reduce((s, r) => s + (r.paidAmount ?? 0), 0)
  // ص2: بیعانهٔ payment-rail در `prepaidAmount` آینهٔ خالص است — نه ردیف
  // `deposit:` و نه `deposit_refund:` را دوباره در paid دخیل کن.
  const paymentsForPaid = input.payments.filter((p) => !isDepositRailReference(p.reference))
  const walletApplied = Math.max(0, input.walletApplied ?? 0)
  // استرداد پولِ برگشته است: از «گرفته‌شده» کم می‌شود، نه اینکه ردیفش گم شود.
  // اصلاحِ پرداختِ اشتباه هم همین است — دفتر append-only است (v1.30).
  const paid =
    input.ledgerPaidNet != null
      ? input.ledgerPaidNet + walletApplied
      : prepaid +
        paidOnRecords +
        paymentsForPaid.filter((p) => p.kind === "payment").reduce((s, p) => s + p.amount, 0) -
        paymentsForPaid.filter((p) => p.kind === "refund").reduce((s, p) => s + p.amount, 0) +
        walletApplied
  const discount = input.payments
    .filter((p) => p.kind === "discount")
    .reduce((s, p) => s + p.amount, 0)
  const remaining = Math.max(0, total - paid - discount)
  // جلسهٔ دوره هم باید تأیید شود — پولش قبلاً گرفته شده ولی «چه کاری انجام شد»
  // همچنان ادعای پزشک است تا وقتی پذیرش تأییدش کند
  const unconfirmed = input.services.filter((s) => s.confirmed === false).length
  return { total, paid, discount, remaining, unconfirmed, settled: remaining === 0 && unconfirmed === 0 }
}

/** وضعیت‌هایی که ردیفشان در «جریان امروز» زنده است، نه بایگانی */
export const ACTIVE_FLOW_STATUSES = [
  "booked",
  "confirmed",
  "arrived",
  "in_visit",
] as const satisfies AppointmentStatus[]

/**
 * ترتیب صف پذیرش: هرکه زودتر رسیده جلوتر است؛ کسی که هنوز نرسیده به ترتیب
 * ساعت نوبتش می‌آید و **بعد از** رسیده‌ها می‌نشیند. بدون این، مراجعِ ساعت ۹
 * که هنوز نیامده جلوی مراجعِ ساعت ۱۰ که نشسته می‌ماند.
 */
export function queueOrder<T extends { status: AppointmentStatus; startsAt: string }>(rows: T[]): T[] {
  // کسی که داخل ویزیت است جلوتر از رسیده‌هاست، نه ته صف
  const rank = (r: T) => (r.status === "in_visit" ? 0 : r.status === "arrived" ? 1 : 2)
  // مقایسهٔ زمانی، نه رشته‌ای: یک `startsAt` با `+03:30` ترتیب رشته‌ای را خراب می‌کرد
  return [...rows].sort(
    (a, b) => rank(a) - rank(b) || Date.parse(a.startsAt) - Date.parse(b.startsAt),
  )
}

/**
 * «نفر بعدی» پنل پزشک. `arrived` را هیچ دکمه‌ای نمی‌زند (تصمیم مالک
 * ۲۰۲۶-۰۸-۱۱: مراجع سر ساعتش رسیده فرض می‌شود)، پس فیلترِ فقط `arrived` همیشه
 * خالی بود و «نفر بعدی» و «شروع درمان» هرگز پیدا نمی‌شدند (فاز ۳). رسیده‌ها
 * همچنان جلوترند چون `queueOrder` رتبه‌شان را بالاتر می‌گذارد.
 */
export function nextInQueue<T extends { status: AppointmentStatus; startsAt: string }>(rows: T[]): T | null {
  const waiting = rows.filter((r) => r.status === "arrived" || r.status === "booked" || r.status === "confirmed")
  return queueOrder(waiting)[0] ?? null
}

/**
 * بستن روز فقط وقتی هیچ کار بازی نمانده باشد (`README §8`).
 * از `v1.15` «باز» یعنی یا پول مانده یا خدمتِ تأییدنشده — همان تعریف `settled`.
 * برای **دکمهٔ بستن صندوق** از `canCloseCashDay` استفاده کنید (v1.91: ماندهٔ
 * پرداخت‌نشده مجاز است؛ نوبت باز / خدمت تأییدنشده نه).
 */
export function canCloseDay(rows: { settled: boolean }[]): boolean {
  return rows.every((r) => r.settled)
}

/**
 * گارد بستن صندوق (تصمیم مالک ۲۰۲۶-۱۱-۲۰ / CONTRACTS v1.91):
 * - نوبتِ بازِ بالینی (`booked`/`confirmed`/`arrived`/`in_visit`) → ممنوع
 * - خدمتِ تأییدنشده روی هر نوبت → ممنوع
 * - ماندهٔ پرداخت‌نشده به‌تنهایی → مجاز (به تب بدهی می‌رود)
 */
export function cashDayCloseBlockers(
  rows: { status: string; unconfirmed: number }[],
): { open: number; unconfirmed: number } {
  let open = 0
  let unconfirmed = 0
  for (const row of rows) {
    if ((ACTIVE_FLOW_STATUSES as readonly string[]).includes(row.status)) open += 1
    else if (row.unconfirmed > 0) unconfirmed += 1
  }
  return { open, unconfirmed }
}

export function canCloseCashDay(rows: { status: string; unconfirmed: number }[]): boolean {
  const b = cashDayCloseBlockers(rows)
  return b.open === 0 && b.unconfirmed === 0
}

/**
 * موجودی به واحد **مصرف** ذخیره می‌شود؛ این فقط نمایش «۳ جعبه و ۱ ویال» را
 * می‌سازد. نسبت خالی یعنی خرید و مصرف یک واحدند.
 */
export function packBreakdown(
  stock: number,
  packRatio: number | null | undefined,
): { packs: number; rest: number } | null {
  if (!packRatio || packRatio <= 1 || stock < 0) return null
  // در هزارمِ صحیح حساب می‌شود، نه شناور: `6 % 1.2` در `JS` می‌داد
  // `2.22e-16` و همان عدد بدون گرد‌کردن روی صفحه چاپ می‌شد
  const s = Math.round(stock * 1000)
  const r = Math.round(packRatio * 1000)
  return { packs: Math.floor(s / r), rest: (s % r) / 1000 }
}

/**
 * لینکِ پنلِ ویزیتِ یک نوبت. `day` همیشه از خودِ نوبت می‌آید: پنل فهرستِ **یک
 * روز** را می‌خواند، پس لینکِ بی‌`day` برای نوبتِ دیروز یا فردا پنلِ خالی باز
 * می‌کرد («نوبت پیدا نشد»). همهٔ لینک‌ها از همین می‌گذرند (فاز ۳).
 */
export function visitHref(appointmentId: string, at: string | Date): string {
  return `/visit?appointment=${appointmentId}&day=${tehranIsoDate(at)}`
}
