import { toPersianDigits } from "@/lib/digits"

/**
 * مبلغ صحیح ریالی را با جداکننده هزارگان فارسی (٬) و ارقام فارسی نمایش می‌دهد.
 * منفی (ضرر تقسیم سود): علامت U+2212 داخل جداکننده جهت LRI/PDI تا در سلول RTL سمت درست بنشیند.
 */
export function formatRial(amount: number): string {
  const digits = formatAmount(amount)
  return digits === "—" ? digits : `${digits} ریال`
}

/**
 * درصد تغییر با علامت. علامت پیشوندی در بند راست‌به‌چپ خنثی است و بدون
 * `LRI`/`PDI` سر عدد می‌پرد («۱۲٪+») — همان درسی که `formatRial` گرفته.
 */
export function formatDelta(ratio: number): string {
  const pct = toPersianDigits(String(Math.round(Math.abs(ratio) * 100)))
  return `⁦${ratio < 0 ? "−" : "+"}${pct}٪⁩`
}

/** همان مبلغ **بدون واحد** — جایی که واحد یک‌بار در سربرگ آمده (محور نمودار) */
export function formatAmount(amount: number): string {
  if (!Number.isFinite(amount)) return "—"
  const digits = toPersianDigits(Math.abs(Math.round(amount)).toLocaleString("en-US").replaceAll(",", "٬"))
  return amount < 0 ? `⁦−${digits}⁩` : digits
}
