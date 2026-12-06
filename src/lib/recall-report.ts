export const RECALL_MANAGEMENT_COHORT = "current_due_date" as const
export const RECALL_ATTEMPT_WINDOW = "lifetime_until_asOf" as const

export type RecallReportMetrics = {
  total: number
  booked: number
  dismissed: number
  open: number
  overdueCount: number
  conversionRate: number | null
  meanOverdueDays: number | null
  callAttempts: number
  smsAttempts: number
  whatsappAttempts: number
  totalAttempts: number
}

export type RecallManagementMetrics = RecallReportMetrics

export type RecallManagementAggregateRow = {
  group_kind: "total" | "assignee" | "line"
  group_id: string | null
  group_name: string | null
  total: unknown
  booked: unknown
  dismissed: unknown
  open: unknown
  overdue_count: unknown
  overdue_days_sum: unknown
  call_attempts: unknown
  sms_attempts: unknown
  whatsapp_attempts: unknown
}

export type RecallManagementBreakdown = {
  id: string | null
  name: string | null
  metrics: RecallManagementMetrics
}

export type RecallManagementReport = {
  from: string
  to: string
  asOf: string
  cohort: typeof RECALL_MANAGEMENT_COHORT
  attemptWindow: typeof RECALL_ATTEMPT_WINDOW
  total: RecallManagementMetrics
  byAssignee: RecallManagementBreakdown[]
  byLine: RecallManagementBreakdown[]
}

function dbNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Finalizes counters produced by the SQL aggregation. Ratios deliberately use
 * the due-date cohort as their denominator; contact attempts are not a second
 * population and never increase `total`.
 */
export function recallMetricsFromAggregate(
  row: Pick<
    RecallManagementAggregateRow,
    | "total"
    | "booked"
    | "dismissed"
    | "open"
    | "overdue_count"
    | "overdue_days_sum"
    | "call_attempts"
    | "sms_attempts"
    | "whatsapp_attempts"
  >,
): RecallManagementMetrics {
  const total = dbNumber(row.total)
  const booked = dbNumber(row.booked)
  const overdueCount = dbNumber(row.overdue_count)
  const callAttempts = dbNumber(row.call_attempts)
  const smsAttempts = dbNumber(row.sms_attempts)
  const whatsappAttempts = dbNumber(row.whatsapp_attempts)

  return {
    total,
    booked,
    dismissed: dbNumber(row.dismissed),
    open: dbNumber(row.open),
    overdueCount,
    conversionRate: total === 0 ? null : booked / total,
    meanOverdueDays:
      overdueCount === 0 ? null : dbNumber(row.overdue_days_sum) / overdueCount,
    callAttempts,
    smsAttempts,
    whatsappAttempts,
    totalAttempts: callAttempts + smsAttempts + whatsappAttempts,
  }
}

const EMPTY_TOTAL_ROW: RecallManagementAggregateRow = {
  group_kind: "total",
  group_id: null,
  group_name: null,
  total: 0,
  booked: 0,
  dismissed: 0,
  open: 0,
  overdue_count: 0,
  overdue_days_sum: 0,
  call_attempts: 0,
  sms_attempts: 0,
  whatsapp_attempts: 0,
}

function breakdown(row: RecallManagementAggregateRow): RecallManagementBreakdown {
  return {
    id: row.group_id,
    name: row.group_name,
    metrics: recallMetricsFromAggregate(row),
  }
}

function compareBreakdown(a: RecallManagementBreakdown, b: RecallManagementBreakdown) {
  if (a.id === null) return b.id === null ? 0 : 1
  if (b.id === null) return -1
  return (a.name ?? "").localeCompare(b.name ?? "", "fa") || a.id.localeCompare(b.id)
}

export function buildRecallManagementReport(
  rows: RecallManagementAggregateRow[],
  window: { from: Date; to: Date },
  asOf: Date,
): RecallManagementReport {
  const totalRow = rows.find((row) => row.group_kind === "total") ?? EMPTY_TOTAL_ROW

  return {
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    asOf: asOf.toISOString(),
    cohort: RECALL_MANAGEMENT_COHORT,
    attemptWindow: RECALL_ATTEMPT_WINDOW,
    total: recallMetricsFromAggregate(totalRow),
    byAssignee: rows
      .filter((row) => row.group_kind === "assignee")
      .map(breakdown)
      .sort(compareBreakdown),
    byLine: rows
      .filter((row) => row.group_kind === "line")
      .map(breakdown)
      .sort(compareBreakdown),
  }
}
