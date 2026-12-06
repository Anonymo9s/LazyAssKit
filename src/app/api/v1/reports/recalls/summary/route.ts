// CONTRACTS §3 — `GET /reports/recalls/summary` (scope=reports_ro)
import { and, count, gte, lt, notInArray, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { csvResponse } from "@/lib/csv"
import { CLOSED_RECALL_STATES as CLOSED, OPEN_RECALL_STATES } from "@/lib/recall"
import { windowFromRequest } from "@/lib/report"
import { withToken } from "@/lib/token-auth"

const recalls = schema.recalls

export const GET = withToken(async (request, { token }) => {
  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)

  const result = await withTenant(token.tid, async (tx) => {
    const rows = await tx
      .select({ state: recalls.state, n: count() })
      .from(recalls)
      .where(and(gte(recalls.dueDate, window.from), lt(recalls.dueDate, window.to)))
      .groupBy(recalls.state)

    // عمداً بازه ندارد: پیگیریِ سررسیدگذشتهٔ ماه قبل هم هنوز باز است.
    // نامش `_all` است تا با `from`/`to` پاسخ اشتباه گرفته نشود.
    const [overdue] = await tx
      .select({ n: count() })
      .from(recalls)
      .where(and(lt(recalls.dueDate, sql`now()`), notInArray(recalls.state, [...CLOSED])))
    return { rows, overdue: overdue?.n ?? 0 }
  })

  const byState = Object.fromEntries(recalls.state.enumValues.map((state) => [state, 0]))
  for (const row of result.rows) byState[row.state] = row.n
  const total = result.rows.reduce((acc, r) => acc + r.n, 0)
  const open = OPEN_RECALL_STATES.reduce((acc, state) => acc + (byState[state] ?? 0), 0)

  if (new URL(request.url).searchParams.get("format") === "csv") {
    return csvResponse("recalls-summary.csv", [
      ["وضعیت", "تعداد"],
      ...Object.entries(byState).map(([state, n]) => [state, n]),
      ["جمع بازه", total],
      ["باز", open],
      ["سررسیدگذشتهٔ باز (کل)", result.overdue],
    ])
  }

  return NextResponse.json({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    by_state: byState,
    total,
    open,
    overdue_all: result.overdue,
  })
}, "reports_ro")
