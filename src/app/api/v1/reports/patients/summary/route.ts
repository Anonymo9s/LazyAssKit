// CONTRACTS §3 — `GET /reports/patients/summary` (scope=reports_ro)
import { count, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { csvResponse } from "@/lib/csv"
import { windowFromRequest } from "@/lib/report"
import { withToken } from "@/lib/token-auth"

const patients = schema.patients
const lines = schema.serviceLines

export const GET = withToken(async (request, { token }) => {
  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)

  // یک کوئری: کل بیماران هر لاین بعلاوه تازه‌های داخل بازه (`filter` پستگرس)
  const rows = await withTenant(token.tid, (tx) =>
    tx
      .select({
        lineCode: lines.code,
        lineName: lines.name,
        total: count(),
        fresh: sql<string>`count(*) filter (where ${patients.createdAt} >= ${window.from} and ${patients.createdAt} < ${window.to})`,
      })
      .from(patients)
      .innerJoin(lines, eq(lines.id, patients.originLineId))
      .groupBy(lines.id, lines.code, lines.name)
      .orderBy(lines.code),
  )

  const byLine = rows.map((r) => ({
    line_code: r.lineCode,
    line_name: r.lineName,
    total_all_time: r.total,
    new_in_window: Number(r.fresh ?? 0),
  }))

  if (new URL(request.url).searchParams.get("format") === "csv") {
    return csvResponse("patients-summary.csv", [
      ["کد لاین", "نام لاین", "کل بیماران", "جدید در بازه"],
      ...byLine.map((r) => [r.line_code, r.line_name, r.total_all_time, r.new_in_window]),
      [
        "جمع",
        "",
        byLine.reduce((acc, r) => acc + r.total_all_time, 0),
        byLine.reduce((acc, r) => acc + r.new_in_window, 0),
      ],
    ])
  }

  return NextResponse.json({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    // نامش صریح است چون بازه فقط روی «تازه‌ها» اثر دارد، نه روی کل پرونده‌ها
    total_all_time: byLine.reduce((acc, r) => acc + r.total_all_time, 0),
    new_in_window: byLine.reduce((acc, r) => acc + r.new_in_window, 0),
    by_line: byLine,
  })
}, "reports_ro")
