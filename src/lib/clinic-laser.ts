/**
 * Clinic-owned laser line + unit (Owner LAZ-68).
 *
 * Line `L` / «لیزر» with provider «واحد لیزر» is clinic equipment — not a
 * renter. Booking/recording any laser-line service must use that unit
 * (required, never empty). Settlement: no contract → 100% clinic, without
 * the missing-contract flag (and without own-client full share to the unit).
 */
export const CLINIC_LASER_LINE_CODE = "L"
export const CLINIC_LASER_PROVIDER_NAME = "واحد لیزر"

export function isClinicLaserLineCode(code: string | null | undefined): boolean {
  return code === CLINIC_LASER_LINE_CODE
}

export function isClinicLaserProviderName(name: string | null | undefined): boolean {
  return (name ?? "").trim() === CLINIC_LASER_PROVIDER_NAME
}

export type ClinicLaserProviderRow = {
  id: string
  name: string
  lineId: string | null
}

/**
 * Prefer exact «واحد لیزر» on the given laser line id.
 * Refuses ambiguous duplicates (null) so callers can 409.
 */
export function pickClinicLaserProvider(
  rows: ClinicLaserProviderRow[],
  laserLineId: string,
): ClinicLaserProviderRow | null {
  const exact = rows.filter(
    (r) => r.lineId === laserLineId && isClinicLaserProviderName(r.name),
  )
  if (exact.length === 1) return exact[0]
  return null
}

/**
 * When recording/booking on the laser line, the provider must be the clinic
 * unit. Returns the required provider id, or null if the unit is missing.
 */
export function requiredClinicLaserProviderId(
  lineCode: string | null | undefined,
  laserLineId: string | null | undefined,
  providersOnTenant: ClinicLaserProviderRow[],
): { required: false } | { required: true; providerId: string | null } {
  if (!isClinicLaserLineCode(lineCode) || !laserLineId) return { required: false }
  const unit = pickClinicLaserProvider(providersOnTenant, laserLineId)
  return { required: true, providerId: unit?.id ?? null }
}
