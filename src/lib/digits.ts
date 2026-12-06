// تنها منبع تبدیل ارقام — هر جای دیگری از همین‌جا import کند.
const PERSIAN_ZERO = 0x06f0 // ۰..۹
const ARABIC_ZERO = 0x0660 // ٠..٩ (Arabic-Indic)

/** ارقام فارسی و عربی‌ـهندی را به ASCII تبدیل می‌کند */
export function toLatinDigits(input: string): string {
  return input.replace(/[۰-۹٠-٩]/g, (d) => {
    const code = d.codePointAt(0)!
    return String(code - (code >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_ZERO))
  })
}

/** ارقام ASCII را به فارسی تبدیل می‌کند (فقط برای نمایش) */
export function toPersianDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => String.fromCodePoint(PERSIAN_ZERO + Number(d)))
}

/**
 * جداکننده‌ها را می‌گیرد و ارقام را لاتین می‌کند — **بدون** قضاوت دربارهٔ
 * درست‌بودنِ شماره. مالِ **جست‌وجو** است: تایپِ ناقصِ `0913` باید همان `0913`
 * بماند تا الگوی `ilike` کار کند.
 */
export function normalizePhone(input: string): string {
  return toLatinDigits(input.trim()).replace(/[\s-]/g, "")
}

const MOBILE = /^09\d{9}$/

/**
 * هر شکلی که یک شمارهٔ موبایل ایران تایپ می‌شود، به `09xxxxxxxxx`.
 * خروجی `null` یعنی موبایل نیست — تلفن ثابت هم همین‌جا رد می‌شود.
 */
export function toMobile(input: string): string | null {
  let d = toLatinDigits(input).replace(/[\s()-]/g, "")
  if (d.startsWith("+98")) d = `0${d.slice(3)}`
  else if (d.startsWith("0098")) d = `0${d.slice(4)}`
  else if (d.startsWith("98") && d.length === 12) d = `0${d.slice(2)}`
  else if (d.startsWith("9") && d.length === 10) d = `0${d}`
  return MOBILE.test(d) ? d : null
}

/**
 * شکلی که در پایگاه داده **نوشته** می‌شود.
 *
 * چرا جدا از `normalizePhone`: آن یکی فقط جداکننده می‌گیرد، پس
 * `+989121112233` و `09121112233` دو رشتهٔ متفاوت ذخیره می‌شدند و هر مقایسهٔ
 * دقیقی بینشان رد می‌شد — از جمله گاردِ «این شماره از قبل بیمار است» در ورودِ
 * گروهی و بستنِ خودکارِ سرنخ در ثبتِ پرونده. آن گاردها بی‌صدا از کار می‌افتادند،
 * نه با خطا (یافتهٔ بازبینی امنیتی، `v1.24`).
 *
 * چیزی که موبایل نیست (تلفن ثابت، شمارهٔ ناقصِ واردشده از اکسل) دست‌نخورده
 * می‌ماند: نباید داده‌ای را که نمی‌فهمیم بازنویسی کنیم.
 */
export function storablePhone(input: string): string {
  return toMobile(input) ?? normalizePhone(input)
}

/**
 * نمایش امن در فهرست‌ها (پذیرش موبایل): وسط شماره مخفی می‌شود.
 * ورودی خالی → "—"؛ کوتاه‌تر از استاندارد → همان نرمال‌شده بدون افشای کامل الگو.
 */
export function maskPhone(input: string | null | undefined): string {
  if (!input?.trim()) return "—"
  const d = normalizePhone(input)
  if (d.length < 7) return d
  return `${d.slice(0, 4)}***${d.slice(-4)}`
}

/**
 * از رشتهٔ جست‌وجوی بیمار (`/patients?q=` از نوبت‌ها و مشابه) حدس می‌زند
 * پیش‌پر کردن دیالوگ «بیمار جدید» نام است یا تلفن.
 *
 * ⚠️ نباید با `replace(/\D/g, "")` روی رشتهٔ خام فارسی شمرد: `\D` فقط
 * ارقام ASCII را نگه می‌دارد، پس `۰۹۱۲…` طول صفر می‌گرفت و شماره می‌رفت
 * داخل فیلد نام — پرونده بدون تلفن ساخته می‌شد و در فهرست با جست‌وجوی
 * شماره پیدا نمی‌شد (LAZ-30).
 */
export function patientCreatePrefillFromQuery(q: string): { name: string; phone: string } {
  const trimmed = q.trim()
  if (!trimmed) return { name: "", phone: "" }
  const latinDigits = toLatinDigits(trimmed).replace(/\D/g, "")
  if (latinDigits.length >= 8) {
    return { name: "", phone: storablePhone(trimmed) }
  }
  return { name: trimmed, phone: "" }
}
