import { schema, type Tx } from "@/db"
import { currentApiTokenId } from "./token-context"

/**
 * عامل تغییر. کاربر نشست `uid` دارد؛ مسیرهای توکن بیرونی کاربر انسانی ندارند و
 * `uid: null` می‌فرستند (`audit_logs.user_id` برای همین nullable است).
 */
type AuditActor = { tid: string; uid?: string | null }

type AuditEntry = {
  action: string
  entity: string
  entityId?: string | null
  /** فقط چیزی که واقعاً عوض شده — کل ردیف برای create قابل قبول است */
  diff?: Record<string, unknown> | null
}

export const REDACTED = "[حذف‌شده]"

/**
 * موجودیت‌هایی که `name` روی آن‌ها نامِ یک **آدم** است، نه عنوانِ یک چیز.
 * بدون این تفکیک، «نام خدمت از الف به ب رفت» هم پاک می‌شد و دفترِ حسابرسی
 * بی‌خاصیت.
 */
const PERSON_ENTITIES = new Set(["patient", "lead", "user", "provider"])

/** متنِ آزاد — می‌تواند هر چیزی دربارهٔ بیمار داشته باشد، از جمله دادهٔ سلامت */
const FREE_TEXT = new Set(["note", "lostReason", "resolution", "caption"])

/** چهار رقم آخر می‌ماند تا در بررسیِ یک حادثه بشود ردیف را تطبیق داد */
const maskPhone = (value: unknown) =>
  typeof value === "string" && value.length >= 4 ? `***${value.slice(-4)}` : REDACTED

/**
 * `diffOf` مقدار را به شکل `[قبل, بعد]` می‌گذارد و بقیهٔ محل‌ها مقدارِ خام؛
 * هر دو باید یک‌جور پاک شوند. آرایهٔ دوتایی فقط برای کلیدهای `PII` تفسیر
 * می‌شود، پس آرایهٔ واقعیِ کلیدهای دیگر دست نمی‌خورد.
 */
const scrub = (value: unknown, how: (v: unknown) => unknown): unknown =>
  Array.isArray(value) && value.length === 2 ? value.map(how) : how(value)

/**
 * `PII` خام از `diff` بیرون می‌رود — **یک‌جا در نقطهٔ نوشتن**، نه در ۴۶ محلِ
 * صدا زدن.
 *
 * چرا: پاک‌کردن یک سرنخ یا بیمار، رونوشتِ `audit` را پاک نمی‌کرد و نام و تلفن
 * برای همیشه می‌ماند. **نامِ فیلد و خودِ رخدادِ تغییر می‌ماند** — آنچه حسابرسی
 * لازم دارد «چه کسی چه چیزی را کِی عوض کرد» است، و «کدام ردیف» را `entityId`
 * می‌گوید، نه تکرارِ نام.
 */
export function redactPii(
  diff: Record<string, unknown>,
  entity: string,
): Record<string, unknown> {
  const person = PERSON_ENTITIES.has(entity)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(diff)) {
    if (value === undefined) continue
    if (key === "phone") out[key] = scrub(value, maskPhone)
    else if (key === "name" && person) out[key] = scrub(value, () => REDACTED)
    else if (FREE_TEXT.has(key)) out[key] = scrub(value, () => REDACTED)
    // کلیدهای `custom` را خودِ مستأجر تعریف می‌کند و می‌تواند کد ملی و تاریخ
    // تولد باشد؛ کلید می‌ماند (کدام فیلد عوض شد) و مقدار می‌رود
    else if (key === "custom" && value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = Object.fromEntries(Object.keys(value).map((k) => [k, REDACTED]))
    } else out[key] = value
  }
  return out
}

/** کارِ بی‌`uid` کدام توکن بوده؛ بدون آن ردِ ChatGPT و GrokBot از هم جدا نمی‌شد */
export function auditDiff(
  entry: AuditEntry,
  uid: string | null | undefined,
  tokenId: string | null,
): Record<string, unknown> | null {
  const diff = entry.diff ? redactPii(entry.diff, entry.entity) : null
  if (uid || !tokenId) return diff
  return { ...diff, viaToken: tokenId }
}

/** همیشه داخل همان تراکنش تغییر صدا زده شود تا با rollback هم برگردد */
export function logAudit(tx: Tx, actor: AuditActor, entry: AuditEntry) {
  return tx.insert(schema.auditLogs).values({
    tenantId: actor.tid,
    userId: actor.uid ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    diff: auditDiff(entry, actor.uid, currentApiTokenId()),
  })
}

/**
 * بالاتر از این اندازهٔ صفحه، برداشتِ فهرست ردِ ممیزی می‌گذارد.
 *
 * رابط هیچ‌وقت به این عدد نمی‌رسد (`/patients` بیست‌تایی می‌گیرد، `/leads`
 * پیش‌فرضِ بیست‌وپنج)، پس هر درخواستِ بالاتر یا `export` است یا حلقه — هر دو
 * چیزی که باید ردش بماند. پایین‌تر بردنِ آستانه فقط `audit_logs` را با نوفه پر
 * می‌کند و ردِ واقعی را گم.
 */
export const BULK_READ_PAGE_SIZE = 50

/**
 * ردِ برداشتِ انبوهِ فهرست. سقفِ نرخ برداشتِ کلِ بانک را بسته، ولی برداشتِ
 * **زیرِ** سقف تا امروز هیچ ردی نمی‌گذاشت: کسی که با `pageSize=100` صفحه‌به‌صفحه
 * کلِ جدول را بیرون می‌کشید، از دفترِ حسابرسی قابلِ تشخیص نبود.
 *
 * فقط `lead` و `patient` — این دو تا دادهٔ آدم‌اند. و از `v1.33` خودِ
 * `audit_log`: دفتر ممیزی `diff`ِ همان دو را در خود دارد (نام و شمارهٔ
 * ماسک‌شده)، پس ورق‌زدنِ کاملش هم برداشتِ انبوه است و باید ردی بگذارد —
 * وگرنه تنها صفحه‌ای که همه‌چیز را نشان می‌دهد، خودش بی‌شاهد می‌ماند.
 *
 * ⚠️ **خودِ متنِ جست‌وجو ذخیره نمی‌شود، فقط بودنش.** «همه را برداشت» با
 * «دنبالِ یک نفر گشت» باید قابلِ تفکیک باشد، ولی `q` می‌تواند نامِ کاملِ یک
 * بیمار باشد — یعنی همان چیزی که `redactPii` برای بیرون‌نگه‌داشتنش هست. یک
 * `boolean` همان تفکیک را می‌دهد بدون اینکه `PII` تازه‌ای وارد دفتر کند.
 */
export function logBulkRead(
  tx: Tx,
  actor: AuditActor,
  entity: "lead" | "patient" | "audit_log",
  view: { page: number; pageSize: number; total: number; filtered: boolean },
) {
  if (view.pageSize <= BULK_READ_PAGE_SIZE) return
  return logAudit(tx, actor, { action: "bulk_read", entity, diff: { ...view } })
}

/**
 * فیلدهای تغییرکرده به شکل `{ key: [قبل, بعد] }`.
 * مقایسه سطحی است، پس فیلدهای شیئی (مثل `custom`) همیشه تغییرکرده حساب می‌شوند.
 */
export function diffOf(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  for (const [key, value] of Object.entries(after)) {
    if (before[key] !== value) out[key] = [before[key] ?? null, value]
  }
  return out
}
