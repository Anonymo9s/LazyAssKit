import type { CustomFieldDef } from "@/lib/custom-fields"
import { validateCustomValues } from "@/lib/custom-fields"
import {
  completePatientFieldIssues,
  type CompletePatientInput,
} from "@/lib/patient-file"

/**
 * اعتبارسنجی «پرونده کامل» = همان ساخت کامل بیمار (نام، source کلینیک،
 * فیلدهای سفارشی اجباری). یک منبع برای POST create و PATCH complete.
 */
export function validateCompletePatient(
  input: CompletePatientInput,
  fieldDefs: CustomFieldDef[],
): { ok: true; custom: Record<string, unknown> } | { ok: false; error: string; path?: string } {
  const issues = completePatientFieldIssues(input)
  if (issues[0]) return { ok: false, error: issues[0].message, path: issues[0].path }
  const custom = validateCustomValues(fieldDefs, input.custom ?? {})
  if (!custom.ok) {
    return { ok: false, error: Object.values(custom.errors)[0] ?? "فیلدهای سفارشی نامعتبرند" }
  }
  return { ok: true, custom: custom.data }
}
