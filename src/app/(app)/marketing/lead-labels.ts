// برچسب‌های فارسی بازاریابی برای **کلاینت**.
//
// عمداً از `lib/marketing.ts` جدا است: آن فایل `drizzle` و `pg` را می‌کشد و
// هیچ کامپوننت کلاینتی نباید آن را `import` کند.
import type { PillTone } from "@/components/design-bits"
import { toPersianDigits } from "@/lib/digits"

// `dueLabel` در `v1.24` حذف شد: با رفتنِ کارتِ «امروز باید زنگ بزنی»، سررسیدِ
// تماس دیگر هیچ فهرستی را نمی‌ساخت و هیچ‌جا رندر نمی‌شد.

/**
 * درصدِ صحیح با ارقام فارسی. مقدارِ **منفی** (بازگشت سرمایهٔ زیان‌ده) علامتش را
 * `U+2212` می‌گیرد داخل جداکنندهٔ جهت `LRI`/`PDI` — همان درسی که `money.ts`
 * گرفته: تیرهٔ `ASCII` در بندِ راست‌به‌چپ خنثی است و سرِ عدد می‌پرد.
 * `null` یعنی مخرج صفر بوده و عددی وجود ندارد.
 */
export function pct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—"
  const digits = toPersianDigits(String(Math.round(Math.abs(value) * 100)))
  return value < 0 ? `⁦−${digits}⁩٪` : `${digits}٪`
}

export const SOURCE_LABEL = {
  instagram: "اینستاگرام",
  /**
   * «معرفی دوست» بود و تنگ‌تر از واقعیتِ کلینیک: معرف می‌تواند پزشک یا مرکز
   * دیگری هم باشد. اسمش عمداً **همان** فیلدِ سفارشیِ `referral_source` است تا
   * منشی بفهمد این دو یکی‌اند — این‌جا می‌گوید «از راه ارجاع»، آن‌جا می‌گوید
   * «چه کسی». گزینهٔ تازه به `enum` اضافه نشد چون `referral` دقیقاً همین است
   * (تصمیم مالک ۲۰۲۶-۰۸-۱۵).
   */
  referral: "منبع ارجاع",
  signage: "تابلو و بنر",
  website: "وب‌سایت",
  walk_in: "مراجعهٔ حضوری",
  phone: "تماس تلفنی",
  other: "دیگر",
} as const

export type LeadSource = keyof typeof SOURCE_LABEL

/** برچسب و رنگِ وضعیت — همان چهار حالتی که کارت `2a` نشان می‌دهد */
export const STATUS_META: Record<LeadStatus, { label: string; tone: PillTone }> = {
  new: { label: "در انتظار تماس", tone: "amber" },
  contacted: { label: "تماس گرفته شد", tone: "blue" },
  consulted: { label: "مشاوره گرفته", tone: "blue" },
  won: { label: "تبدیل شد", tone: "green" },
  lost: { label: "سرد شده", tone: "gray" },
}

export type LeadStatus = "new" | "contacted" | "consulted" | "won" | "lost"

export const EVENT_LABEL = {
  call: "تماس تلفنی",
  sms: "پیامک",
  message: "پیام (دایرکت، واتساپ)",
  visit: "مراجعهٔ حضوری",
  note: "یادداشت",
  status: "تغییر وضعیت",
} as const

export type LeadEventKind = keyof typeof EVENT_LABEL
