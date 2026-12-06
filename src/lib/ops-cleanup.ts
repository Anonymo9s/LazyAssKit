/**
 * Owner ops cleanup (LAZ-68) — pure selection / mapping helpers.
 *
 * Scripts: `src/db/ops-cleanup.ts` (dry-run default, `--apply` explicit).
 * No SMS, cash, deletes of financial/patient history, or patient PII in logs.
 */
import type { AppointmentStatus } from "./appointment"
import { canTransitionAppointment } from "./appointment"
import { tehranMidnight } from "./date"
import type { RecallState } from "./recall"
import { canTransitionRecallState, OPEN_RECALL_STATES } from "./recall"

/** 6 Mehr 1405 — stale open appointments strictly before this Tehran day. */
export const STALE_APPOINTMENT_BEFORE_ISO = "2026-09-28"

/**
 * 1 Azar 1405 — recall queue restart. Pending recalls with `due_date` strictly
 * before this Tehran midnight (i.e. due on/before 30 Aban 1405) are expired.
 */
export const RECALL_EXPIRE_BEFORE_ISO = "2026-11-22"

/** Line that historically held laser (`seed` / `CONTRACTS`). */
export const LASER_LINE_CODE = "L"

/** Display-name match for the clinic laser unit provider (MEMORY / owner request). */
export const LASER_PROVIDER_NAME_MATCH = "واحد لیزر"

export const OPS_SCRIPT_TAG = "ops-cleanup"

/** Stored on `appointments.cancel_reason` for ops audit (status itself is `expired`). */
export const STALE_APPOINTMENT_EXPIRE_REASON =
  "منقضی — پاکسازی عملیاتی (نوبت باز قبل از ۶ مهر ۱۴۰۵)"

export const RECALL_EXPIRE_RESOLUTION =
  "منقضی — پاکسازی عملیاتی (پیگیری‌های سررسید تا ۳۰ آبان ۱۴۰۵)"

/** Open / stuck statuses eligible for stale cleanup. */
export const STALE_OPEN_STATUSES = [
  "booked",
  "confirmed",
  "arrived",
  "in_visit",
] as const satisfies readonly AppointmentStatus[]

export type StaleOpenStatus = (typeof STALE_OPEN_STATUSES)[number]

/**
 * All stale open statuses → dedicated `expired` (Owner 2026-11-23).
 * Must NOT use `no_show` / `canceled` (false no-shows, KPI pollution, rebook recalls).
 */
export function mapStaleAppointmentStatus(from: AppointmentStatus): AppointmentStatus {
  if ((STALE_OPEN_STATUSES as readonly string[]).includes(from)) return "expired"
  return from
}

/** Guard: mapped target must be a legal transition (or no-op). */
export function assertStaleTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return canTransitionAppointment(from, to)
}

export function staleAppointmentCutoff(): Date {
  return tehranMidnight(STALE_APPOINTMENT_BEFORE_ISO)
}

export function recallExpireCutoff(): Date {
  return tehranMidnight(RECALL_EXPIRE_BEFORE_ISO)
}

export function isOpenRecallState(state: RecallState): boolean {
  return (OPEN_RECALL_STATES as readonly string[]).includes(state)
}

export function canExpireRecall(state: RecallState): boolean {
  return canTransitionRecallState(state, "dismissed")
}

export function isRecallDueForExpire(dueDate: Date, cutoff: Date = recallExpireCutoff()): boolean {
  return dueDate.getTime() < cutoff.getTime()
}

export type LaserProviderRow = {
  id: string
  name: string
  lineCode: string | null
  type: string
  code: string | null
}

/**
 * Prefer exact «واحد لیزر» on line L; fall back to name match on L only.
 * Refuses ambiguous multi-match without an exact name hit.
 */
export function pickLaserProvider(rows: LaserProviderRow[]): LaserProviderRow | null {
  const onL = rows.filter((r) => r.lineCode === LASER_LINE_CODE)
  if (onL.length === 0) return null
  const exact = onL.filter((r) => r.name.trim() === LASER_PROVIDER_NAME_MATCH)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null
  const fuzzy = onL.filter((r) => r.name.includes("لیزر"))
  return fuzzy.length === 1 ? fuzzy[0] : null
}

export type ContractEndCandidate = {
  id: string
  providerId: string
  effectiveFrom: Date
  effectiveTo: Date | null
}

/** Open (or still open past as-of) contracts to soft-end at `asOf`. */
export function contractsNeedingEnd(
  rows: ContractEndCandidate[],
  asOf: Date,
): ContractEndCandidate[] {
  return rows.filter((c) => c.effectiveTo === null || c.effectiveTo.getTime() > asOf.getTime())
}

/** Read-only aggregate SQL for V / coordinator (no PII). Paste into prod replica. */
export const READONLY_COUNT_SQL = {
  laserProvider: `
-- 1a) Laser line + provider candidates (ids/codes/types only)
SELECT p.id, p.type, p.code, l.code AS line_code, l.name AS line_name, l.active, l.owns_clients
FROM providers p
JOIN service_lines l ON l.id = p.line_id
WHERE l.code = 'L'
ORDER BY p.created_at;
`.trim(),

  laserOpenContracts: `
-- 1b) Open contracts on laser-line providers
SELECT c.id, c.provider_id, c.rule_type, c.rate, c.rent_amount,
       c.effective_from, c.effective_to
FROM contracts c
JOIN providers p ON p.id = c.provider_id
JOIN service_lines l ON l.id = p.line_id
WHERE l.code = 'L'
  AND (c.effective_to IS NULL OR c.effective_to > now())
ORDER BY c.effective_from;
`.trim(),

  unassignedLaserAppointments: `
-- 1c) Unassigned laser appointments (provider_id IS NULL, laser line via service or note/history)
-- Primary: appointments with null provider whose catalog service is on line L
SELECT count(*)::int AS unassigned_laser_via_service
FROM appointments a
JOIN service_catalog s ON s.id = a.service_id
JOIN service_lines l ON l.id = s.line_id
WHERE a.provider_id IS NULL
  AND l.code = 'L';

-- Also: open appointments on laser providers that somehow lost provider (should be 0)
SELECT count(*)::int AS open_on_laser_provider
FROM appointments a
JOIN providers p ON p.id = a.provider_id
JOIN service_lines l ON l.id = p.line_id
WHERE l.code = 'L'
  AND a.status IN ('booked','confirmed','arrived','in_visit');
`.trim(),

  staleNeverClosed: `
-- 2) Never-closed before 6 Mehr 1405 — become status=expired (0078), not no_show/canceled
SELECT a.status, count(*)::int AS n
FROM appointments a
WHERE a.starts_at < timestamptz '2026-09-28 00:00:00+03:30'
  AND a.status IN ('booked','confirmed','arrived','in_visit')
GROUP BY a.status
ORDER BY a.status;

SELECT count(*)::int AS total_stale_open
FROM appointments a
WHERE a.starts_at < timestamptz '2026-09-28 00:00:00+03:30'
  AND a.status IN ('booked','confirmed','arrived','in_visit');

SELECT e.enumlabel
FROM pg_enum e
JOIN pg_type t ON t.oid = e.enumtypid
WHERE t.typname = 'appointment_status'
ORDER BY e.enumsortorder;
`.trim(),

  pendingRecallsThrough30Aban: `
-- 3) Pending follow-ups due on/before 30 Aban 1405 (due_date < 1 Azar 1405 Tehran)
SELECT r.state, count(*)::int AS n
FROM recalls r
WHERE r.state IN ('open','snoozed')
  AND r.due_date < timestamptz '2026-11-22 00:00:00+03:30'
GROUP BY r.state
ORDER BY r.state;

SELECT count(*)::int AS total_pending_to_expire
FROM recalls r
WHERE r.state IN ('open','snoozed')
  AND r.due_date < timestamptz '2026-11-22 00:00:00+03:30';
`.trim(),
} as const
