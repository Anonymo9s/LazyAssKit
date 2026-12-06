import { sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import {
  buildRecallManagementReport,
  type RecallManagementAggregateRow,
} from "@/lib/recall-report"
import { windowFromRequest } from "@/lib/report"

export const GET = withAuth(async (request, { session }) => {
  // `withAuth` also accepts the management-shaped baryon session. This report
  // is intentionally human-only because it exposes staff performance groups.
  if (!session.uid) return jsonError(403, "این گزارش فقط برای نشست انسانی مدیریت است")

  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)

  // One instant governs event inclusion and overdue age throughout the query.
  const asOf = new Date()
  const result = await withTenant(session.tid, (tx) =>
    tx.execute<RecallManagementAggregateRow>(sql`
      with cohort as materialized (
        select
          r.id,
          r.tenant_id,
          r.patient_id,
          r.assignee_id,
          r.state,
          r.due_date
        from recalls r
        where r.tenant_id = current_setting('app.tenant_id')::uuid
          and r.due_date >= ${window.from}
          and r.due_date < ${window.to}
      ),
      event_counts as materialized (
        select
          e.tenant_id,
          e.recall_id,
          count(*) filter (where e.kind = 'call')::bigint as call_attempts,
          count(*) filter (where e.kind = 'sms')::bigint as sms_attempts,
          count(*) filter (where e.kind = 'whatsapp')::bigint as whatsapp_attempts
        from recall_events e
        inner join cohort c
          on c.tenant_id = e.tenant_id
         and c.id = e.recall_id
        where e.tenant_id = current_setting('app.tenant_id')::uuid
          and e.created_at <= ${asOf}
        group by e.tenant_id, e.recall_id
      ),
      base as materialized (
        select
          c.id,
          c.state,
          c.due_date,
          c.assignee_id,
          u.name as assignee_name,
          p.origin_line_id as line_id,
          l.name as line_name,
          coalesce(ec.call_attempts, 0)::bigint as call_attempts,
          coalesce(ec.sms_attempts, 0)::bigint as sms_attempts,
          coalesce(ec.whatsapp_attempts, 0)::bigint as whatsapp_attempts
        from cohort c
        inner join patients p
          on p.tenant_id = c.tenant_id
         and p.id = c.patient_id
        left join users u
          on u.tenant_id = c.tenant_id
         and u.id = c.assignee_id
        left join service_lines l
          on l.tenant_id = p.tenant_id
         and l.id = p.origin_line_id
        left join event_counts ec
          on ec.tenant_id = c.tenant_id
         and ec.recall_id = c.id
      )
      select
        case
          when grouping(b.assignee_id) = 0 then 'assignee'
          when grouping(b.line_id) = 0 then 'line'
          else 'total'
        end as group_kind,
        case
          when grouping(b.assignee_id) = 0 then b.assignee_id
          when grouping(b.line_id) = 0 then b.line_id
          else null
        end as group_id,
        case
          when grouping(b.assignee_id) = 0 then b.assignee_name
          when grouping(b.line_id) = 0 then b.line_name
          else null
        end as group_name,
        count(*)::bigint as total,
        count(*) filter (where b.state = 'booked')::bigint as booked,
        count(*) filter (where b.state = 'dismissed')::bigint as dismissed,
        count(*) filter (where b.state in ('open', 'snoozed'))::bigint as open,
        count(*) filter (
          where b.state in ('open', 'snoozed')
            and b.due_date < ${asOf}
        )::bigint as overdue_count,
        coalesce(sum(
          extract(epoch from (${asOf}::timestamptz - b.due_date)) / 86400.0
        ) filter (
          where b.state in ('open', 'snoozed')
            and b.due_date < ${asOf}
        ), 0)::double precision as overdue_days_sum,
        coalesce(sum(b.call_attempts), 0)::bigint as call_attempts,
        coalesce(sum(b.sms_attempts), 0)::bigint as sms_attempts,
        coalesce(sum(b.whatsapp_attempts), 0)::bigint as whatsapp_attempts
      from base b
      group by grouping sets (
        (),
        (b.assignee_id, b.assignee_name),
        (b.line_id, b.line_name)
      )
    `),
  )

  return NextResponse.json(
    buildRecallManagementReport(result.rows, window, asOf),
  )
}, ["management"])
