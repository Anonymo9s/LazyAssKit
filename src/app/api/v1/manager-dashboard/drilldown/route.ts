// Drill-down rows behind manager-dashboard KPI / sales / doctor boxes (ticket 09).
// Same cash and confirmed-record definitions as `GET /manager-dashboard`.
import { and, count, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { OCCUPYING_STATUSES } from "@/lib/appointment"
import { receivedBetween } from "@/lib/cash-day"
import {
  DRILLDOWN_TITLES,
  MANAGER_DASHBOARD_ROLES,
  parseDrilldownMetric,
} from "@/lib/manager-dashboard-drilldown"
import { tehranIsoDate } from "@/lib/date"
import { inclusiveToIso, parseManagerDashboardWindow } from "@/lib/manager-dashboard-window"
import { managerDashboardProfit, rentLinesOf } from "@/lib/dashboard-profit"
import { patientReceivablesDrilldownBetween } from "@/lib/dashboard-receivables-db"
import { maskPhone } from "@/lib/digits"
import { computePeriod } from "@/lib/settlement-db"

const records = schema.serviceRecords
const services = schema.serviceCatalog
const providers = schema.providers
const patients = schema.patients
const appts = schema.appointments
const payments = schema.payments
const packagePayments = schema.packagePayments
const patientPackages = schema.patientPackages
const packages = schema.packages

const uuid = z.uuid()

type Row = {
  id: string
  patientId: string | null
  patientName: string | null
  patientCode: string | null
  /** Masked phone for receivables rows (same `maskPhone` as patient list) */
  patientPhone?: string | null
  serviceName: string | null
  providerName: string | null
  at: string
  amount: number
  /** Receivables: billed total after record discount / package price */
  total?: number
  /** Receivables: money counted as paid */
  paid?: number
  /** Receivables: remaining unpaid */
  remaining?: number
  kind?: "appointment" | "walk_in" | "package"
  appointmentId?: string | null
  method: string | null
  status: string | null
  note: string | null
}

export const GET = withAuth(
  async (request, { session }) => {
    const params = new URL(request.url).searchParams
    const metric = parseDrilldownMetric(params.get("metric"))
    if (!metric) return jsonError(400, "metric نامعتبر است")

    const window = parseManagerDashboardWindow(params)
    if (!window.ok) return jsonError(400, window.error)
    const { from, to, days } = window
    const { page, pageSize, offset } = parsePaging(params)

    const serviceId = params.get("serviceId")
    const providerId = params.get("providerId")
    if (metric === "service") {
      if (!serviceId || !uuid.safeParse(serviceId).success) return jsonError(400, "خدمت نامعتبر است")
    }
    if (metric === "provider") {
      if (!providerId || !uuid.safeParse(providerId).success) return jsonError(400, "پزشک نامعتبر است")
    }

    const data = await withTenant(session.tid, async (tx) => {
      const [tenant] = await tx.select({ config: schema.tenants.config }).from(schema.tenants).limit(1)
      const confirmed = isNotNull(records.confirmedAt)
      const title = DRILLDOWN_TITLES[metric]
      let subtitle: string | null = null
      let summary: Record<string, number | string | null> = {}
      let rows: Row[] = []
      let total = 0

      if (metric === "revenue" || metric === "service") {
        const where = and(
          gte(records.performedAt, from),
          lt(records.performedAt, to),
          confirmed,
          metric === "service" ? eq(records.serviceId, serviceId!) : undefined,
        )
        if (metric === "service") {
          const [svc] = await tx
            .select({ name: services.name })
            .from(services)
            .where(eq(services.id, serviceId!))
            .limit(1)
          if (!svc) return { missing: "service" as const }
          subtitle = svc.name
        }
        // LAZ-86: summary net must be after record discounts (not raw amount).
        const [totals] = await tx
          .select({
            n: count(),
            gross: sql<string>`coalesce(sum(${records.amount}), 0)`,
            discount: sql<string>`coalesce(sum(${records.discount}), 0)`,
            net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
          })
          .from(records)
          .where(where)
        total = totals?.n ?? 0
        summary = {
          gross: Number(totals?.gross ?? 0),
          discount: Number(totals?.discount ?? 0),
          net: Number(totals?.net ?? 0),
          records: total,
        }
        const list = await tx
          .select({
            id: records.id,
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            serviceName: services.name,
            providerName: providers.name,
            at: records.performedAt,
            amount: records.amount,
            discount: records.discount,
          })
          .from(records)
          .innerJoin(patients, eq(patients.id, records.patientId))
          .innerJoin(services, eq(services.id, records.serviceId))
          .innerJoin(providers, eq(providers.id, records.providerId))
          .where(where)
          .orderBy(desc(records.performedAt), records.id)
          .limit(pageSize)
          .offset(offset)
        rows = list.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: r.serviceName,
          providerName: r.providerName,
          at: r.at.toISOString(),
          // Row amount shown as net after discount; note carries gross when discounted
          amount: r.amount - r.discount,
          method: null,
          status: null,
          note:
            r.discount > 0
              ? `ناخالص ${r.amount} · تخفیف ${r.discount}`
              : null,
        }))
        // Revenue KPI also includes package cash in the window — append on page 1 only for the revenue metric.
        if (metric === "revenue" && page === 1) {
          const pkgRows = await tx
            .select({
              id: packagePayments.id,
              patientId: patients.id,
              patientName: patients.name,
              patientCode: patients.code,
              packageName: packages.name,
              at: packagePayments.createdAt,
              amount: packagePayments.amount,
              kind: packagePayments.kind,
              method: packagePayments.method,
            })
            .from(packagePayments)
            .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
            .innerJoin(patients, eq(patients.id, patientPackages.patientId))
            .innerJoin(packages, eq(packages.id, patientPackages.packageId))
            .where(and(gte(packagePayments.createdAt, from), lt(packagePayments.createdAt, to)))
            .orderBy(desc(packagePayments.createdAt), packagePayments.id)
            .limit(Math.min(25, pageSize))
          const extra = pkgRows.map((r) => ({
            id: r.id,
            patientId: r.patientId,
            patientName: r.patientName,
            patientCode: r.patientCode,
            serviceName: r.packageName,
            providerName: null,
            at: r.at.toISOString(),
            amount: r.kind === "refund" ? -r.amount : r.amount,
            method: r.method,
            status: null,
            note: "دریافتی دوره",
          }))
          const [pkgSum] = await tx
            .select({
              n: count(),
              net: sql<string>`coalesce(sum(case when ${packagePayments.kind} = 'refund' then -${packagePayments.amount} else ${packagePayments.amount} end), 0)`,
            })
            .from(packagePayments)
            .where(and(gte(packagePayments.createdAt, from), lt(packagePayments.createdAt, to)))
          summary = {
            ...summary,
            packageNet: Number(pkgSum?.net ?? 0),
            packageRows: pkgSum?.n ?? 0,
            revenue: Number(totals?.net ?? 0) + Number(pkgSum?.net ?? 0),
          }
          rows = [...rows, ...extra]
        }
      } else if (metric === "packages") {
        const where = and(gte(packagePayments.createdAt, from), lt(packagePayments.createdAt, to))
        const [totals] = await tx
          .select({
            n: count(),
            net: sql<string>`coalesce(sum(case when ${packagePayments.kind} = 'refund' then -${packagePayments.amount} else ${packagePayments.amount} end), 0)`,
          })
          .from(packagePayments)
          .where(where)
        total = totals?.n ?? 0
        summary = { net: Number(totals?.net ?? 0), records: total }
        const list = await tx
          .select({
            id: packagePayments.id,
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            packageName: packages.name,
            at: packagePayments.createdAt,
            amount: packagePayments.amount,
            kind: packagePayments.kind,
            method: packagePayments.method,
          })
          .from(packagePayments)
          .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
          .innerJoin(patients, eq(patients.id, patientPackages.patientId))
          .innerJoin(packages, eq(packages.id, patientPackages.packageId))
          .where(where)
          .orderBy(desc(packagePayments.createdAt), packagePayments.id)
          .limit(pageSize)
          .offset(offset)
        rows = list.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: r.packageName,
          providerName: null,
          at: r.at.toISOString(),
          amount: r.kind === "refund" ? -r.amount : r.amount,
          method: r.method,
          status: null,
          note: r.kind === "refund" ? "استرداد دوره" : "قسط / فروش دوره",
        }))
      } else if (metric === "received") {
        const cash = await receivedBetween(tx, from, to, { tenantConfig: tenant?.config })
        summary = {
          received: cash.received,
          recordPaid: cash.recordPaid,
          prepaid: cash.prepaid,
          pos: cash.byMethod.pos,
          cash: cash.byMethod.cash,
          transfer: cash.byMethod.transfer,
        }
        // Visit payments (payment/refund only — discounts are not cash drawer)
        const visitWhere = and(
          gte(payments.createdAt, from),
          lt(payments.createdAt, to),
          inArray(payments.kind, ["payment", "refund"]),
        )
        const visitList = await tx
          .select({
            id: payments.id,
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            providerName: providers.name,
            at: payments.createdAt,
            amount: payments.amount,
            kind: payments.kind,
            method: payments.method,
          })
          .from(payments)
          .innerJoin(appts, eq(appts.id, payments.appointmentId))
          .innerJoin(patients, eq(patients.id, appts.patientId))
          .leftJoin(providers, eq(providers.id, appts.providerId))
          .where(visitWhere)
          .orderBy(desc(payments.createdAt), payments.id)
          .limit(pageSize)
          .offset(offset)
        const [visitTotal] = await tx.select({ n: count() }).from(payments).where(visitWhere)
        total = visitTotal?.n ?? 0
        rows = visitList.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: null,
          providerName: r.providerName,
          at: r.at.toISOString(),
          amount: r.kind === "refund" ? -r.amount : r.amount,
          method: r.method,
          status: null,
          note: r.kind === "refund" ? "استرداد نوبت" : "پرداخت نوبت",
        }))
        if (page === 1) {
          const pkgList = await tx
            .select({
              id: packagePayments.id,
              patientId: patients.id,
              patientName: patients.name,
              patientCode: patients.code,
              packageName: packages.name,
              at: packagePayments.createdAt,
              amount: packagePayments.amount,
              kind: packagePayments.kind,
              method: packagePayments.method,
            })
            .from(packagePayments)
            .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
            .innerJoin(patients, eq(patients.id, patientPackages.patientId))
            .innerJoin(packages, eq(packages.id, patientPackages.packageId))
            .where(and(gte(packagePayments.createdAt, from), lt(packagePayments.createdAt, to)))
            .orderBy(desc(packagePayments.createdAt), packagePayments.id)
            .limit(Math.min(25, pageSize))
          rows = [
            ...rows,
            ...pkgList.map((r) => ({
              id: r.id,
              patientId: r.patientId,
              patientName: r.patientName,
              patientCode: r.patientCode,
              serviceName: r.packageName,
              providerName: null,
              at: r.at.toISOString(),
              amount: r.kind === "refund" ? -r.amount : r.amount,
              method: r.method,
              status: null,
              note: "دریافتی دوره",
            })),
          ]
        }
      } else if (metric === "receivables") {
        // Full unpaid list — same totals as KPI card; no paging truncate so
        // Σ remaining on the page matches «طلب از بیماران».
        const drill = await patientReceivablesDrilldownBetween(tx, from, to)
        summary = {
          patientReceivables: drill.patientReceivables,
          serviceOutstanding: drill.serviceOutstanding,
          packageOutstanding: drill.packageOutstanding,
        }
        total = drill.rows.length
        rows = drill.rows.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          patientPhone: maskPhone(r.patientPhone),
          serviceName: r.itemName,
          providerName: r.providerName,
          at: r.at,
          amount: r.remaining,
          total: r.total,
          paid: r.paid,
          remaining: r.remaining,
          kind: r.kind,
          appointmentId: r.appointmentId,
          method: null,
          status: null,
          note: r.kind === "package" ? "دوره" : r.kind === "walk_in" ? "بدون نوبت" : "نوبت",
        }))
      } else if (metric === "profit") {
        const period = await computePeriod(tx, from, to)
        const totals = managerDashboardProfit(period, { from, to })
        summary = {
          profit: totals.profit,
          clinicShare: totals.clinicShare,
          materials: totals.materials,
          providerShares: totals.providerShares,
          contractRent: totals.contractRent,
        }
        const named = period.filter((p) => p.providerId !== null)
        const ids = named.map((p) => p.providerId!)
        const nameRows =
          ids.length === 0
            ? []
            : await tx
                .select({ id: providers.id, name: providers.name })
                .from(providers)
                .where(inArray(providers.id, ids))
        const names = new Map(nameRows.map((r) => [r.id, r.name]))
        // Sort by clinic net after materials minus rent (dashboard KPI unit)
        const sorted = [...named].sort(
          (a, b) =>
            b.clinicNetAfterMaterials -
            rentLinesOf(b) -
            (a.clinicNetAfterMaterials - rentLinesOf(a)),
        )
        total = sorted.length
        rows = sorted.slice(offset, offset + pageSize).map((p) => {
          const rent = rentLinesOf(p)
          return {
            id: p.providerId!,
            patientId: null,
            patientName: null,
            patientCode: null,
            serviceName: null,
            providerName: names.get(p.providerId!) ?? "ارائه‌دهنده",
            at: from.toISOString(),
            amount: p.clinicNetAfterMaterials - rent,
            method: null,
            status: null,
            note: `سهم کلینیک ${p.clinicShare - rent} · مواد ${p.consumableCost} · سهم ارائه‌دهنده ${p.providerShare}${
              rent ? ` · اجاره (کامل) ${rent}` : ""
            }`,
          }
        })
      } else if (metric === "occupancy" || metric === "lost") {
        const statuses =
          metric === "occupancy"
            ? [...OCCUPYING_STATUSES]
            : (["canceled", "no_show"] as const)
        const where = and(gte(appts.startsAt, from), lt(appts.startsAt, to), inArray(appts.status, [...statuses]))
        const [totals] = await tx.select({ n: count() }).from(appts).where(where)
        total = totals?.n ?? 0
        summary = { appointments: total }
        const list = await tx
          .select({
            id: appts.id,
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            serviceName: services.name,
            providerName: providers.name,
            at: appts.startsAt,
            status: appts.status,
          })
          .from(appts)
          .innerJoin(patients, eq(patients.id, appts.patientId))
          .leftJoin(services, eq(services.id, appts.serviceId))
          .leftJoin(providers, eq(providers.id, appts.providerId))
          .where(where)
          .orderBy(desc(appts.startsAt), appts.id)
          .limit(pageSize)
          .offset(offset)
        rows = list.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: r.serviceName,
          providerName: r.providerName,
          at: r.at.toISOString(),
          amount: 0,
          method: null,
          status: r.status,
          note: null,
        }))
      } else if (metric === "returning") {
        const confirmedWhere = and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed)
        const returning = tx
          .select({ patientId: records.patientId, c: count().as("c") })
          .from(records)
          .where(confirmedWhere)
          .groupBy(records.patientId)
          .having(sql`count(*) > 1`)
          .as("returning")
        const [totals] = await tx.select({ n: count() }).from(returning)
        total = totals?.n ?? 0
        summary = { patients: total }
        const list = await tx
          .select({
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            visits: returning.c,
          })
          .from(returning)
          .innerJoin(patients, eq(patients.id, returning.patientId))
          .orderBy(desc(returning.c), patients.name)
          .limit(pageSize)
          .offset(offset)
        rows = list.map((r) => ({
          id: r.patientId,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: null,
          providerName: null,
          at: from.toISOString(),
          amount: 0,
          method: null,
          status: null,
          note: `${r.visits} مراجعه در بازه`,
        }))
      } else if (metric === "provider") {
        const [prov] = await tx
          .select({ id: providers.id, name: providers.name })
          .from(providers)
          .where(eq(providers.id, providerId!))
          .limit(1)
        if (!prov) return { missing: "provider" as const }
        subtitle = prov.name
        const where = and(
          gte(records.performedAt, from),
          lt(records.performedAt, to),
          confirmed,
          eq(records.providerId, providerId!),
        )
        const [totals] = await tx
          .select({
            n: count(),
            gross: sql<string>`coalesce(sum(${records.amount}), 0)`,
            discount: sql<string>`coalesce(sum(${records.discount}), 0)`,
            net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
          })
          .from(records)
          .where(where)
        const [apptTotals] = await tx
          .select({
            n: count(),
            canceled: sql<string>`count(*) filter (where ${appts.status} in ('canceled','no_show'))`,
          })
          .from(appts)
          .where(and(gte(appts.startsAt, from), lt(appts.startsAt, to), eq(appts.providerId, providerId!)))
        total = totals?.n ?? 0
        summary = {
          gross: Number(totals?.gross ?? 0),
          discount: Number(totals?.discount ?? 0),
          net: Number(totals?.net ?? 0),
          records: total,
          appointments: apptTotals?.n ?? 0,
          canceled: Number(apptTotals?.canceled ?? 0),
        }
        const list = await tx
          .select({
            id: records.id,
            patientId: patients.id,
            patientName: patients.name,
            patientCode: patients.code,
            serviceName: services.name,
            at: records.performedAt,
            amount: records.amount,
            discount: records.discount,
          })
          .from(records)
          .innerJoin(patients, eq(patients.id, records.patientId))
          .innerJoin(services, eq(services.id, records.serviceId))
          .where(where)
          .orderBy(desc(records.performedAt), records.id)
          .limit(pageSize)
          .offset(offset)
        rows = list.map((r) => ({
          id: r.id,
          patientId: r.patientId,
          patientName: r.patientName,
          patientCode: r.patientCode,
          serviceName: r.serviceName,
          providerName: prov.name,
          at: r.at.toISOString(),
          amount: r.amount - r.discount,
          method: null,
          status: null,
          note:
            r.discount > 0
              ? `ناخالص ${r.amount} · تخفیف ${r.discount}`
              : null,
        }))
      }

      return { title, subtitle, summary, rows, total, missing: null as null }
    })

    if ("missing" in data && data.missing === "service") return jsonError(404, "خدمت پیدا نشد")
    if ("missing" in data && data.missing === "provider") return jsonError(404, "پزشک پیدا نشد")

    return NextResponse.json(
      {
        metric,
        title: data.title,
        subtitle: data.subtitle,
        days,
        from: from.toISOString(),
        to: to.toISOString(),
        fromIso: tehranIsoDate(from),
        toIsoInclusive: inclusiveToIso(to),
        summary: data.summary,
        rows: data.rows,
        total: data.total,
        page,
        pageSize,
      },
      { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    )
  },
  [...MANAGER_DASHBOARD_ROLES],
)
