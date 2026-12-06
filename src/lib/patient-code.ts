import { eq, like } from "drizzle-orm"
import { schema, type Tx } from "@/db"

/** بزرگ‌ترین شماره در کدهای هم‌پیشوند؛ `P12` با پیشوند `P` می‌شود ۱۲ */
export function maxCodeSuffix(codes: string[], prefix: string): number {
  let max = 0
  for (const code of codes) {
    if (!code.startsWith(prefix)) continue
    const rest = code.slice(prefix.length)
    // پیشوند `P` کد لاین `PL` را هم می‌گیرد؛ فقط دنبالهٔ کاملاً عددی معتبر است
    if (!/^\d+$/.test(rest)) continue
    const n = Number(rest)
    if (n > max) max = n
  }
  return max
}

/** حرف مشتری‌های خودِ کلینیک — مشتری بدون مالکِ شخصی این پیشوند را می‌گیرد */
export const CLINIC_CODE_PREFIX = "C"

/**
 * کد بعدی بیمار: حرفِ **لاینِ مالک** بعلاوهٔ حرفِ **ارائه‌دهنده** بعلاوهٔ شماره
 * ترتیبی — `FM3046` یعنی فیشالِ محمدی، `SF12` یعنی اسکالپ‌واسکرابِ فاضل.
 * مالکیتِ پول همچنان به لاین می‌چسبد؛ حرف دوم فقط برای تشخیص است، چون یک لاین
 * می‌تواند چند ارائه‌دهنده داشته باشد (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
 *
 * ارائه‌دهندهٔ بی‌حرف یا نیامدنش یعنی پیشوند تک‌حرفیِ لاین؛ نبودِ لاین مالک یعنی
 * استخر کلینیک با پیشوند `C`.
 *
 * `null` یعنی شناسهٔ لاین یا ارائه‌دهنده داده شده ولی پیدا نشد. درج توسط صداکننده و در
 * همین تراکنش انجام می‌شود؛ چون دو درخواست هم‌زمان می‌توانند یک شماره بگیرند،
 * صداکننده باید خطای یکتایی `patients_tenant_code` را بگیرد و کل تراکنش را
 * دوباره اجرا کند.
 *
 * ponytail: همهٔ کدهای هم‌پیشوند خوانده می‌شوند (نه `max()` در SQL) تا منطق
 * شماره‌گذاری تست‌پذیر بماند؛ اگر تعداد خیلی زیاد شد، به شمارندهٔ اختصاصی یا
 * `max()` در دیتابیس ارتقا داده شود.
 */
export async function nextPatientCode(
  tx: Tx,
  originLineId: string | null,
  originProviderId: string | null = null,
): Promise<string | null> {
  let prefix = CLINIC_CODE_PREFIX
  if (originLineId) {
    const [line] = await tx
      .select({ code: schema.serviceLines.code })
      .from(schema.serviceLines)
      .where(eq(schema.serviceLines.id, originLineId))
      .limit(1)
    if (!line) return null
    prefix = line.code

    // حرف دوم = ارائه‌دهنده (تصمیم مالک ۲۰۲۶-۰۸-۰۹): `FM` یعنی فیشالِ محمدی.
    // ارائه‌دهندهٔ بی‌حرف پیشوند را تک‌حرفی نگه می‌دارد — لاینی مثل لیزر که
    // تفکیک شخصی نمی‌خواهد همان `L` می‌ماند.
    if (originProviderId) {
      const [provider] = await tx
        .select({ code: schema.providers.code })
        .from(schema.providers)
        .where(eq(schema.providers.id, originProviderId))
        .limit(1)
      if (!provider) return null
      if (provider.code) prefix += provider.code
    }
  }

  // فیلتر فقط روی خود کد است، نه مالکیت: کدهای قدیمیِ ایمپورت‌شده هم باید شمرده
  // شوند وگرنه شمارهٔ تکراری تولید می‌شود
  const rows = await tx
    .select({ code: schema.patients.code })
    .from(schema.patients)
    .where(like(schema.patients.code, `${prefix}%`))

  return `${prefix}${maxCodeSuffix(rows.map((r) => r.code), prefix) + 1}`
}

export const pgCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null ? (error as { code?: string }).code : undefined

/**
 * خطای نقض یکتایی Postgres (`23505`) — برای تلاش دوباره در تولید کد.
 * drizzle خطای درایور را داخل `DrizzleQueryError.cause` می‌پیچد، پس هر دو لایه دیده می‌شود.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (pgCode(error) === "23505") return true
  const cause = typeof error === "object" && error !== null ? (error as { cause?: unknown }).cause : undefined
  return pgCode(cause) === "23505"
}
