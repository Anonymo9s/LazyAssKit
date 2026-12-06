import { eq, sql, type AnyColumn, type SQL } from "drizzle-orm"
import type { SessionPayload } from "./session"

/** فقط نقش «لاین» محدود به یک لاین است؛ بقیه نقش‌ها همه لاین‌ها را می‌بینند */
type Scoped = Pick<SessionPayload, "role" | "lineId">

/**
 * قطعه `where` برای محدودکردن نتیجه به لاین کاربر.
 * `undefined` یعنی بدون محدودیت. نقش «لاین» بدون `lineId` هیچ ردیفی نمی‌بیند —
 * برگرداندن `undefined` در آن حالت یعنی دیدن همه چیز، که نشت داده است.
 *
 * ⚠️ **انتخاب بین این و `ownerScope` با ستون تعیین می‌شود، نه با مسیر:**
 * `service_records.line_id` (کارِ خودِ لاین) → `lineScope`.
 * `patients.origin_line_id` (مالکیت مشتری) → `ownerScope`.
 * قبلاً فهرست بیماران `ownerScope` داشت ولی مسیرهای تکی `lineScope`، و نقش
 * «لاین» ۱۷۸۹ پرونده را در فهرست می‌دید و با کلیک «بیمار پیدا نشد» می‌گرفت.
 */
export function lineScope(session: Scoped, column: AnyColumn): SQL | undefined {
  switch (session.role) {
    case "management":
    case "secretary":
    case "sales":
      return undefined
    case "line":
      return session.lineId ? eq(column, session.lineId) : sql`false`
    default:
      // نقش ناشناخته = هیچ — پیش‌فرض باید انکار باشد، نه دسترسی کامل
      return sql`false`
  }
}

/**
 * همان `lineScope` برای **مالکیت مشتری** (`patients.origin_line_id`).
 *
 * استخر مشترک (`origin_line_id` خالی) برای نقش «لاین» بسته است — خواندن و
 * نوشتن هر دو. این شامل تلفن، سوابق و عکس است. تصمیمِ قبلیِ `v1.34` (دیدن
 * آری) برگردانده شد: لاین فقط لاین خودش را می‌بیند.
 *
 * `is null` عمداً این‌جا نیست. برگرداندنش یعنی همان نشت. `management`،
 * `secretary` و `sales` همچنان بدون فیلترند (`undefined`).
 *
 * تابع جدا از `lineScope` مانده تا محل فراخوان بگوید ستون، مالکیت بیمار است
 * نه لاینِ خودِ ردیف خدمت.
 */
export function ownerScope(session: Scoped, column: AnyColumn): SQL | undefined {
  return lineScope(session, column)
}

/**
 * نوشتن روی مالکیت بیمار. برای نقش «لاین» همان مرزِ خواندن است: استخر مشترک
 * و لاین غریبه هر دو بسته‌اند. جدا مانده تا نقطهٔ نوشتن در محل فراخوان پیدا باشد.
 */
export function ownerWriteScope(session: Scoped, column: AnyColumn): SQL | undefined {
  return lineScope(session, column)
}

/**
 * نسخهٔ boolean همان مرز، برای پاسخ‌هایی که ردیف را می‌آورند و بعد نام و تلفن
 * را خط می‌زنند (`GET /visits`، شبکهٔ نوبت). `null` برای «لاین» دیده نمی‌شود.
 */
export function canReadOwner(session: Scoped, originLineId: string | null): boolean {
  switch (session.role) {
    case "management":
    case "secretary":
    case "sales":
      return true
    case "line":
      return originLineId !== null && session.lineId === originLineId
    default:
      return false
  }
}

/** همان `canReadOwner`: نوشتن از خواندن بازتر نیست. */
export function canWriteOwner(session: Scoped, originLineId: string | null): boolean {
  return canReadOwner(session, originLineId)
}

type RecallAssigner = Pick<SessionPayload, "uid" | "role" | "lineId">
type RecallAssignee = Pick<SessionPayload, "role" | "lineId"> & { id: string; active: boolean }

/**
 * مسئول پیگیری باید خودش امکان دیدن پرونده را داشته باشد. کاربر `line` فقط
 * می‌تواند کار را به خودش بسپارد؛ نقش‌های سراسری می‌توانند همکار سراسری یا
 * کاربر همان لاینِ مالک پرونده را انتخاب کنند.
 */
export function canAssignRecallTo(
  session: RecallAssigner,
  originLineId: string | null,
  target: RecallAssignee,
): boolean {
  if (!target.active) return false
  if (target.role === "line" && (originLineId === null || target.lineId !== originLineId)) {
    return false
  }
  if (session.role === "line") return session.uid !== null && target.id === session.uid
  return session.role === "management" || session.role === "secretary" || session.role === "sales"
}

/** نقش «لاین» فقط می‌تواند داخل لاین خودش رکورد بسازد یا تغییر دهد */
export function canWriteLine(session: Scoped, lineId: string): boolean {
  return session.role !== "line" || session.lineId === lineId
}
