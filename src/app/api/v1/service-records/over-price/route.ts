/**
 * LAZ-86 — Keeper / manager read of over-price service records.
 * Patient **initials only** (no full name / phone). Date range via from/to
 * (Tehran midnights, same as reports). Does not send Telegram/SMS.
 */
import { and, count, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { formatJalali } from "@/lib/date"
import { patientInitials } from "@/lib/over-price"
import { windowFromRequest } from "@/lib/report"

const records = schema.serviceRecords
const services = schema.serviceCatalog
const providers = schema.providers
const patients = schema.patients
const lines = schema.serviceLines
const users = schema.users

export const GET = withAuth(async (request, { session }) => {
  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)
  const { pageSize, offset } = parsePaging(new URL(request.url).searchParams)

  const where = and(
    gte(records.performedAt, window.from),
    lt(records.performedAt, window.to),
    isNotNull(records.overPriceExplanation),
  )

  const result = await withTenant(session.tid, async (tx) => {
    // Actor comes from the latest `over_price` audit (line-created rows have
    // null confirmedBy until reception confirms).
    const actorName = sql<string | null>`(
      select ${users.name}
      from ${schema.auditLogs} a
      left join ${users} on ${users.id} = a.user_id
      where a.entity_id = ${records.id}
        and a.entity = 'service_record'
        and a.action = 'over_price'
      order by a.at desc
      limit 1
    )`
    const rows = await tx
      .select({
        id: records.id,
        performedAt: records.performedAt,
        patientName: patients.name,
        serviceName: services.name,
        lineName: lines.name,
        lineCode: lines.code,
        providerName: providers.name,
        catalogAmount: records.overPriceCatalogAmount,
        enteredAmount: records.amount,
        explanation: records.overPriceExplanation,
        userName: actorName,
        confirmedAt: records.confirmedAt,
      })
      .from(records)
      .innerJoin(patients, eq(patients.id, records.patientId))
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .innerJoin(lines, eq(lines.id, records.lineId))
      .where(where)
      .orderBy(desc(records.performedAt), records.id)
      .limit(pageSize)
      .offset(offset)

    const [totals] = await tx.select({ n: count() }).from(records).where(where)

    return {
      from: window.from.toISOString(),
      to: window.to.toISOString(),
      total: totals?.n ?? 0,
      rows: rows.map((r) => {
        const catalog = r.catalogAmount ?? 0
        const entered = r.enteredAmount
        return {
          id: r.id,
          tehranDate: formatJalali(r.performedAt),
          performedAt: r.performedAt.toISOString(),
          patientInitials: patientInitials(r.patientName),
          service: r.serviceName,
          line: r.lineName,
          lineCode: r.lineCode,
          provider: r.providerName,
          catalogAmount: catalog,
          enteredAmount: entered,
          difference: entered - catalog,
          explanation: r.explanation,
          user: r.userName,
          confirmed: r.confirmedAt !== null,
        }
      }),
    }
  })

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management"])
