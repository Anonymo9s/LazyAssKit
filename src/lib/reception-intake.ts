/**
 * بدنهٔ `POST /patients` از میز پذیرش.
 * نیمه‌باز (LAZ-36) فقط نام+موبایل؛ کامل همان فرم قبلی با source/مالکیت.
 */
export function buildReceptionPatientCreateBody(input: {
  partial: boolean
  name: string
  phone: string
  originLineId?: string | null
  originProviderId?: string | null
  source?: string
  custom?: Record<string, unknown>
}): {
  name: string
  phone?: string
  fileStatus?: "partial"
  originLineId?: string | null
  originProviderId?: string | null
  source?: string
  custom?: Record<string, unknown>
} {
  if (input.partial) {
    return {
      name: input.name,
      phone: input.phone,
      fileStatus: "partial",
    }
  }
  return {
    name: input.name,
    phone: input.phone || undefined,
    originLineId: input.originLineId ?? null,
    originProviderId: input.originProviderId ?? null,
    source: input.source,
    custom: input.custom,
  }
}
