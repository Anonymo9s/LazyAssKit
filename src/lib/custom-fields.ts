import { z } from "zod"
import type { customFieldDefs } from "@/db/schema"

export type CustomFieldDef = typeof customFieldDefs.$inferSelect

/** `options` در jsonb ذخیره می‌شود، پس نوعش در زمان کامپایل ناشناخته است */
function optionsOf(def: CustomFieldDef): [string, ...string[]] {
  return (Array.isArray(def.options) ? def.options : []) as [string, ...string[]]
}

const MAX_TEXT_LENGTH = 2000

/** تعریف انتخابی بدون گزینه قابل اعتبارسنجی نیست — به‌جای پذیرش خاموش، رد می‌شود */
function noOptions(def: CustomFieldDef): z.ZodType {
  return z.never({ error: `برای «${def.label}» هیچ گزینه‌ای تعریف نشده است` })
}

function fieldSchema(def: CustomFieldDef): z.ZodType {
  switch (def.fieldType) {
    case "text":
      // همان سقف ۲۰۰۰ کاراکترِ بقیه فیلدهای متنی (schemas.ts) — بدونش هم jsonb
      // و هم کپی‌اش در audit_logs.diff بی‌کران رشد می‌کردند
      return def.required
        ? z.string().trim().min(1).max(MAX_TEXT_LENGTH)
        : z.string().max(MAX_TEXT_LENGTH)
    case "number":
      // مقدارها از JSON می‌آیند؛ coerce رشته و null را هم قبول می‌کرد
      return z.number()
    case "select": {
      const options = optionsOf(def)
      return options.length ? z.enum(options) : noOptions(def)
    }
    case "multiselect": {
      const options = optionsOf(def)
      if (!options.length) return noOptions(def)
      const arr = z.array(z.enum(options))
      return def.required ? arr.min(1) : arr
    }
    case "date":
      // فقط روز (YYYY-MM-DD) — datetime باعث جابه‌جایی یک‌روزه timezone می‌شد
      return z.iso.date()
    case "boolean":
      return z.boolean()
  }
}

/**
 * اسکیمای zod برای مقادیر `custom` بر اساس تعریف‌های فعال.
 * کلیدهای ناشناخته حذف می‌شوند (رفتار پیش‌فرض z.object) تا کلیدهای قدیمیِ
 * باقی‌مانده در jsonb، اعتبارسنجی را نشکنند.
 */
export function buildCustomSchema(defs: CustomFieldDef[]) {
  return z.object(
    Object.fromEntries(
      defs
        .filter((d) => d.active)
        .map((d) => [d.key, d.required ? fieldSchema(d) : fieldSchema(d).optional()]),
    ),
  )
}

function persianMessage(issue: z.core.$ZodIssue, label: string): string {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined ? `${label} الزامی است` : `مقدار ${label} معتبر نیست`
    case "too_small":
      return `${label} الزامی است`
    case "invalid_value":
    case "invalid_element":
      return `گزینه انتخاب‌شده برای ${label} معتبر نیست`
    case "invalid_format":
      return `قالب ${label} معتبر نیست`
    default:
      return `مقدار ${label} معتبر نیست`
  }
}

export type CustomValidation =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; errors: Record<string, string> }

export function validateCustomValues(
  defs: CustomFieldDef[],
  values: Record<string, unknown>,
): CustomValidation {
  const parsed = buildCustomSchema(defs).safeParse(values)
  if (parsed.success) return { ok: true, data: parsed.data }

  const labels = new Map(defs.map((d) => [d.key, d.label]))
  const errors: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? "")
    // اولین خطای هر فیلد کافی است
    errors[key] ??= persianMessage(issue, labels.get(key) ?? key)
  }
  return { ok: false, errors }
}

/**
 * مقادیر ورودی را اعتبارسنجی و روی مقادیر ذخیره‌شده می‌نشاند.
 * کلیدهای فیلدهای غیرفعال‌شده حفظ می‌شوند — هنگام ذخیره **همیشه** از این تابع
 * استفاده کنید، هرگز `custom` را مستقیم با ورودی جایگزین نکنید.
 */
export function mergeCustomValues(
  existing: Record<string, unknown>,
  defs: CustomFieldDef[],
  incoming: Record<string, unknown>,
): CustomValidation {
  const parsed = validateCustomValues(defs, incoming)
  return parsed.ok ? { ok: true, data: { ...existing, ...parsed.data } } : parsed
}
