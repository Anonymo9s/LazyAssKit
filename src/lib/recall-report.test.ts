import { describe, expect, it } from "vitest"
import {
  buildRecallManagementReport,
  recallMetricsFromAggregate,
  type RecallManagementAggregateRow,
} from "./recall-report"

const aggregate = (
  overrides: Partial<RecallManagementAggregateRow> = {},
): RecallManagementAggregateRow => ({
  group_kind: "total",
  group_id: null,
  group_name: null,
  total: "0",
  booked: "0",
  dismissed: "0",
  open: "0",
  overdue_count: "0",
  overdue_days_sum: "0",
  call_attempts: "0",
  sms_attempts: "0",
  whatsapp_attempts: "0",
  ...overrides,
})

describe("recall management report metrics", () => {
  it("uses the recall cohort, not attempts, as the conversion denominator", () => {
    const metrics = recallMetricsFromAggregate(
      aggregate({ total: "4", booked: "1", call_attempts: "12" }),
    )

    expect(metrics.conversionRate).toBe(0.25)
    expect(metrics.total).toBe(4)
  })

  it("does not multiply a recall by its channel attempts or count result events", () => {
    const metrics = recallMetricsFromAggregate(
      aggregate({
        total: "2",
        call_attempts: "3",
        sms_attempts: "2",
        whatsapp_attempts: "1",
      }),
    )

    expect(metrics.total).toBe(2)
    expect(metrics.totalAttempts).toBe(6)
    expect(metrics).not.toHaveProperty("resultAttempts")
  })

  it("averages delay only across currently overdue recalls", () => {
    const metrics = recallMetricsFromAggregate(
      aggregate({ overdue_count: "2", overdue_days_sum: "4.5" }),
    )

    expect(metrics.meanOverdueDays).toBe(2.25)
    expect(recallMetricsFromAggregate(aggregate()).meanOverdueDays).toBeNull()
  })

  it("returns null ratios for an empty cohort and keeps explicit unassigned groups", () => {
    const report = buildRecallManagementReport(
      [
        aggregate(),
        aggregate({ group_kind: "assignee", total: 1 }),
        aggregate({
          group_kind: "assignee",
          group_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          group_name: "کاربر غیرفعال",
          total: 1,
        }),
        aggregate({ group_kind: "line", total: 1 }),
      ],
      {
        from: new Date("2026-09-01T00:00:00.000Z"),
        to: new Date("2026-10-01T00:00:00.000Z"),
      },
      new Date("2026-09-18T08:30:00.000Z"),
    )

    expect(report.total.conversionRate).toBeNull()
    expect(report.byAssignee.at(-1)).toMatchObject({ id: null, name: null })
    expect(report.byLine).toEqual([
      expect.objectContaining({ id: null, name: null }),
    ])
  })
})
