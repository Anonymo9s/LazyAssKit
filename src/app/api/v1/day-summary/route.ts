// خلاصهٔ روز برای گزارش شبانهٔ LazyAss Keeper.
import { and, count, eq, gte, isNotNull, lt, ne, sql, sum } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { formatJalali, tehranIsoDate, tehranMidnight } from "@/lib/date"
import { patientInitials } from "@/lib/over-price"

const appts = schema.appointments
const records = schema.serviceRecords
const payments = schema.payments
const recalls = schema.recalls
const services = schema.serviceCatalog
const providers = schema.providers
const patients = schema.patients
const lines = schema.serviceLines

export const GET = withAuth(async (request, { session }) => {
  const url = new URL(request.url)
  const day = url.searchParams.get("day") ?? tehranIsoDate(new Date())
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return jsonError(400, "روز نامعتبر است")
  const start = tehranMidnight(day)
  const end = new Date(start.getTime() + 86_400_000)

  const summary = await withTenant(session.tid, async (tx) => {
    const [apptRow] = await tx
      .select({ n: count() })
      .from(appts)
      .where(
        and(
          gte(appts.startsAt, start),
          lt(appts.startsAt, end),
          ne(appts.status, "canceled"),
          ne(appts.status, "expired"),
        ),
      )

    const [svcRow] = await tx
      .select({
        n: count(),
        gross: sum(records.amount),
        discount: sum(records.discount),
      })
      .from(records)
      .where(and(gte(records.performedAt, start), lt(records.performedAt, end)))

    const [payRow] = await tx
      .select({ paid: sum(payments.amount) })
      .from(payments)
      .where(
        and(
          gte(payments.createdAt, start),
          lt(payments.createdAt, end),
          eq(payments.kind, "payment"),
        ),
      )

    const [overdue] = await tx
      .select({ n: count() })
      .from(recalls)
      .where(
        and(
          lt(recalls.dueDate, start),
          sql`${recalls.state} in ('open', 'snoozed')`,
        ),
      )

    // LAZ-86: over-price section for Keeper daily report (initials only).
    const overPriceRows = await tx
      .select({
        id: records.id,
        performedAt: records.performedAt,
        patientName: patients.name,
        serviceName: services.name,
        lineName: lines.name,
        providerName: providers.name,
        catalogAmount: records.overPriceCatalogAmount,
        enteredAmount: records.amount,
        explanation: records.overPriceExplanation,
      })
      .from(records)
      .innerJoin(patients, eq(patients.id, records.patientId))
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .innerJoin(lines, eq(lines.id, records.lineId))
      .where(
        and(
          gte(records.performedAt, start),
          lt(records.performedAt, end),
          isNotNull(records.overPriceExplanation),
        ),
      )
      .orderBy(records.performedAt, records.id)
      .limit(50)

    const gross = Number(svcRow?.gross ?? 0)
    const discount = Number(svcRow?.discount ?? 0)
    return {
      day,
      appointments: apptRow?.n ?? 0,
      services: svcRow?.n ?? 0,
      gross,
      discount,
      netServices: gross - discount,
      payments: Number(payRow?.paid ?? 0),
      overdueRecalls: overdue?.n ?? 0,
      overPrice: {
        count: overPriceRows.length,
        rows: overPriceRows.map((r) => {
          const catalog = r.catalogAmount ?? 0
          return {
            id: r.id,
            tehranDate: formatJalali(r.performedAt),
            patientInitials: patientInitials(r.patientName),
            service: r.serviceName,
            line: r.lineName,
            provider: r.providerName,
            catalogAmount: catalog,
            enteredAmount: r.enteredAmount,
            difference: r.enteredAmount - catalog,
            explanation: r.explanation,
          }
        }),
      },
    }
  })

  return NextResponse.json(summary)
}, ["management"])
