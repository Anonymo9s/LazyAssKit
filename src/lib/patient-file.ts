import { toMobile } from "@/lib/digits"

/** مقادیر ستون `patients.file_status` */
export const PATIENT_FILE_STATUSES = ["partial", "complete"] as const
export type PatientFileStatus = (typeof PATIENT_FILE_STATUSES)[number]

export const PARTIAL_FILE_LABEL = "نیمه‌باز"
export const COMPLETE_FILE_LABEL = "کامل"

/**
 * پیام قفل سخت — یکسان در API و UI.
 * کد `patient_file_partial` برای کلاینت پایدار است.
 */
export const PARTIAL_FILE_LOCK_MESSAGE =
  "پرونده نیمه‌باز است — اول پرونده را کامل کنید"

export const PARTIAL_FILE_LOCK_CODE = "patient_file_partial"

export type PatientFileFields = {
  name: string | null | undefined
  phone: string | null | undefined
  fileStatus?: PatientFileStatus | null
}

/**
 * ورودیِ «ساخت کامل» / «تکمیل پرونده» — همان فیلدهای اجباریِ
 * فرم ساخت بیمار بدون `fileStatus:"partial"`.
 *
 * اجباری‌ها (بدون فیلد سفارشی — آن‌ها در `validateCompletePatient`):
 * - نام غیرخالی
 * - اگر تلفن آمده باشد، خالی نباشد
 * - برای مشتری کلینیک (`originLineId` خالی): `source`
 */
export type CompletePatientInput = {
  name: string
  phone?: string | null
  originLineId?: string | null
  source?: string | null
  custom?: Record<string, unknown>
}

export type FieldIssue = { path: string; message: string }

/**
 * همان قیدهای اسکمای ساخت کامل — منبع مشترک UI/سرور/Zod.
 * ⚠️ این فایل کلاینت‌امن است (بدون `db`/`api-utils`).
 */
export function completePatientFieldIssues(input: CompletePatientInput): FieldIssue[] {
  const issues: FieldIssue[] = []
  if (!input.name?.trim()) {
    issues.push({ path: "name", message: "نام بیمار الزامی است" })
  }
  if (input.phone !== undefined && input.phone !== null && !String(input.phone).trim()) {
    issues.push({ path: "phone", message: "شماره تماس نمی‌تواند خالی باشد" })
  }
  if (input.originLineId == null && (input.source == null || input.source === "")) {
    issues.push({ path: "source", message: "طریقه آشنایی را انتخاب کنید" })
  }
  return issues
}

export function missingCompletePatientFields(
  row: PatientFileFields & { originLineId?: string | null; source?: string | null },
): string[] {
  return completePatientFieldIssues({
    name: row.name ?? "",
    phone: row.phone,
    originLineId: row.originLineId,
    source: row.source,
  }).map((i) => i.path)
}

export function isPartialPatientFile(
  status: PatientFileStatus | null | undefined,
): boolean {
  return status === "partial"
}

/** آیا اقدام بالینی/مالی برای این وضعیت پرونده مجاز است؟ */
export function patientFileAllowsClinical(
  row: { fileStatus?: PatientFileStatus | null },
): boolean {
  return !isPartialPatientFile(row.fileStatus)
}

/** @deprecated */
export const patientFileAllowsService = patientFileAllowsClinical

export function isValidPartialPhone(phone: string | null | undefined): boolean {
  return Boolean(toMobile(phone ?? ""))
}
