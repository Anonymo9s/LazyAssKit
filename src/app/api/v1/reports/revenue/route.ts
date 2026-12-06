// CONTRACTS §3 — `GET /reports/revenue?from&to&line=` (scope=reports_ro، فقط‌خواندنی)
import { and, count, eq, gte, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { csvResponse } from "@/lib/csv"
import { packageStillOpen, packageTouchesLine } from "@/lib/package-money"
import { windowFromRequest } from "@/lib/report"
import { withToken } from "@/lib/token-auth"

const records = schema.serviceRecords
const lines = schema.serviceLines
const patientPackages = schema.patientPackages
const packages = schema.packages

/** جمع bigint در پستگرس رشته برمی‌گردد — تبدیل صریح لازم است */
const num = (v: string | null) => Number(v ?? 0)

export const GET = withToken(async (request, { token }) => {
  const params = new URL(request.url).searchParams
  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)

  // فیلتر بر مبنای **حرف لاین** است نه شناسه — مصرف‌کننده بیرونی همان کد را می‌شناسد
  const lineCode = params.get("line")
  if (lineCode && lineCode.length > 10) return jsonError(400, "کد لاین نامعتبر است")

  const where = and(
    gte(records.performedAt, window.from),
    lt(records.performedAt, window.to),
    lineCode ? eq(lines.code, lineCode) : undefined,
  )

  // جلسهٔ دوره از v1.99 مبلغ ندارد (`amount = 0`). نقدِ دوره از دفترِ
  // `package_payments` می‌آید، با تاریخِ خودِ دریافتی. دوره‌های جدید
  // `packages.service_id` و `sessions_total` را خالی می‌گذارند؛ قلم‌ها در
  // `package_items` اند و تعهد باز با `sessions_at_sale` سنجیده می‌شود.
  const onLine = lineCode ? packageTouchesLine(lineCode) : undefined
  const packageCash = await withTenant(token.tid, async (tx) => {
    const [inWindow] = await tx
      .select({
        // استردادِ لغو دوره (فاز ۶) منفی شمرده می‌شود
        prepaidInWindow: sql<string>`coalesce(sum(case when ${schema.packagePayments.kind} = 'refund' then -${schema.packagePayments.amount} else ${schema.packagePayments.amount} end), 0)`,
      })
      .from(schema.packagePayments)
      .innerJoin(patientPackages, eq(patientPackages.id, schema.packagePayments.patientPackageId))
      .innerJoin(packages, eq(packages.id, patientPackages.packageId))
      .where(
        and(
          gte(schema.packagePayments.createdAt, window.from),
          lt(schema.packagePayments.createdAt, window.to),
          onLine,
        ),
      )
    // تعهد باز: پولِ گرفته‌شدهٔ دوره‌هایی که هنوز جلسه دارند — عمداً بازه‌ای
    // نیست و روی کشِ `paid_amount` می‌ماند (جمعِ کل، نه تاریخ‌دار)
    const [open] = await tx
      .select({
        openPrepaidAll: sql<string>`coalesce(sum(${patientPackages.paidAmount}), 0)`,
      })
      .from(patientPackages)
      .innerJoin(packages, eq(packages.id, patientPackages.packageId))
      .where(and(packageStillOpen(), onLine))
    return [{ prepaidInWindow: inWindow?.prepaidInWindow ?? null, openPrepaidAll: open?.openPrepaidAll ?? null }]
  })

  const rows = await withTenant(token.tid, (tx) =>
    tx
      .select({
        lineId: lines.id,
        lineCode: lines.code,
        lineName: lines.name,
        net: sql<string>`sum(${records.amount} - ${records.discount})`,
        paid: sql<string>`sum(${records.paidAmount})`,
        discount: sql<string>`sum(${records.discount})`,
        records: count(),
      })
      .from(records)
      .innerJoin(lines, eq(lines.id, records.lineId))
      .where(where)
      .groupBy(lines.id, lines.code, lines.name)
      .orderBy(lines.code),
  )

  const byLine = rows.map((r) => ({
    line_id: r.lineId,
    line_code: r.lineCode,
    line_name: r.lineName,
    net: num(r.net),
    paid: num(r.paid),
    discount: num(r.discount),
    records: r.records,
  }))
  const sum = (key: "net" | "paid" | "discount" | "records") =>
    byLine.reduce((acc, r) => acc + r[key], 0)

  // همان داده، شکل CSV — پول دوره‌ها در ستون «دریافتی» می‌نشیند چون پول نقد است
  if (params.get("format") === "csv") {
    return csvResponse("revenue.csv", [
      ["کد لاین", "نام لاین", "خالص", "دریافتی", "تخفیف", "تعداد خدمت"],
      ...byLine.map((r) => [r.line_code, r.line_name, r.net, r.paid, r.discount, r.records]),
      ["جمع", "", sum("net"), sum("paid"), sum("discount"), sum("records")],
      ["دریافتی دوره‌ها در بازه", "", "", num(packageCash[0]?.prepaidInWindow ?? null), "", ""],
      ["تعهد باز دوره‌ها (کل)", "", "", num(packageCash[0]?.openPrepaidAll ?? null), "", ""],
    ])
  }

  return NextResponse.json({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    total: { net: sum("net"), paid: sum("paid"), discount: sum("discount"), records: sum("records") },
    // جلسهٔ دوره در `net` نیست (مبلغش صفر است). پولِ دریافتیِ دوره اینجاست.
    package_prepaid_in_window: num(packageCash[0]?.prepaidInWindow ?? null),
    package_open_prepaid_all: num(packageCash[0]?.openPrepaidAll ?? null),
    by_line: byLine,
  })
}, "reports_ro")
