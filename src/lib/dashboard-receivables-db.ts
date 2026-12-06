/**
 * DB loader for manager-dashboard patient receivables (LAZ-163 / LAZ-165).
 * Read-only; does not touch settlement or exports.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import {
  buildReceivableDrilldown,
  managerDashboardReceivables,
  type DashboardReceivablesTotals,
  type ReceivableAppointmentRowInput,
  type ReceivableDrilldownRow,
} from "@/lib/dashboard-receivables"

const records = schema.serviceRecords
const payments = schema.payments
const appts = schema.appointments
const patientPackages = schema.patientPackages
const patients = schema.patients
const providers = schema.providers
const services = schema.serviceCatalog
const packages = schema.packages

type WindowRecord = {
  id: string
  appointmentId: string | null
  amount: number
  discount: number
  paidAmount: number
  confirmedAt: Date | null
  patientPackageId: string | null
  patientId: string
  patientName: string
  patientCode: string
  patientPhone: string | null
  serviceName: string
  providerName: string
  performedAt: Date
}

async function loadWindowRecords(tx: Tx, from: Date, to: Date): Promise<WindowRecord[]> {
  return tx
    .select({
      id: records.id,
      appointmentId: records.appointmentId,
      amount: records.amount,
      discount: records.discount,
      paidAmount: records.paidAmount,
      confirmedAt: records.confirmedAt,
      patientPackageId: records.patientPackageId,
      patientId: patients.id,
      patientName: patients.name,
      patientCode: patients.code,
      patientPhone: patients.phone,
      serviceName: services.name,
      providerName: providers.name,
      performedAt: records.performedAt,
    })
    .from(records)
    .innerJoin(patients, eq(patients.id, records.patientId))
    .innerJoin(services, eq(services.id, records.serviceId))
    .innerJoin(providers, eq(providers.id, records.providerId))
    .where(
      and(
        gte(records.performedAt, from),
        lt(records.performedAt, to),
        isNotNull(records.confirmedAt),
        isNull(records.patientPackageId),
      ),
    )
}

/**
 * Outstanding unpaid for confirmed work performed in `[from, to)`, plus
 * remaining balance on packages sold in that same window.
 */
export async function patientReceivablesBetween(
  tx: Tx,
  from: Date,
  to: Date,
): Promise<DashboardReceivablesTotals> {
  const windowRecords = await loadWindowRecords(tx, from, to)

  const walkIns = windowRecords
    .filter((r) => r.appointmentId === null)
    .map((r) => ({
      amount: r.amount,
      discount: r.discount,
      paidAmount: r.paidAmount,
    }))

  const apptIds = [
    ...new Set(
      windowRecords
        .map((r) => r.appointmentId)
        .filter((id): id is string => id !== null),
    ),
  ]

  let appointments: {
    prepaidAmount: number
    services: {
      amount: number
      discount: number
      paidAmount: number
      fromPackage?: boolean
      confirmed?: boolean
    }[]
    payments: { kind: "payment" | "discount" | "refund"; amount: number }[]
  }[] = []

  if (apptIds.length > 0) {
    const [apptRows, allRecs, payRows] = await Promise.all([
      tx
        .select({ id: appts.id, prepaid: appts.prepaidAmount })
        .from(appts)
        .where(inArray(appts.id, apptIds)),
      // Full visit services (same as outstanding / patient history) so remaining
      // matches cash math even if an older record sits on the appointment.
      tx
        .select({
          appointmentId: records.appointmentId,
          amount: records.amount,
          discount: records.discount,
          paidAmount: records.paidAmount,
          patientPackageId: records.patientPackageId,
          confirmedAt: records.confirmedAt,
        })
        .from(records)
        .where(inArray(records.appointmentId, apptIds)),
      tx
        .select({
          appointmentId: payments.appointmentId,
          kind: payments.kind,
          amount: payments.amount,
        })
        .from(payments)
        .where(inArray(payments.appointmentId, apptIds)),
    ])

    appointments = apptRows.map((a) => ({
      prepaidAmount: a.prepaid,
      services: allRecs
        .filter((r) => r.appointmentId === a.id)
        .map((r) => ({
          amount: r.amount,
          discount: r.discount,
          paidAmount: r.paidAmount,
          fromPackage: r.patientPackageId !== null,
          confirmed: r.confirmedAt !== null,
        })),
      payments: payRows
        .filter((p) => p.appointmentId === a.id)
        .map((p) => ({
          kind: p.kind as "payment" | "discount" | "refund",
          amount: p.amount,
        })),
    }))
  }

  const packageRows = await tx
    .select({
      priceAtSale: patientPackages.priceAtSale,
      paidAmount: patientPackages.paidAmount,
      canceledAt: patientPackages.canceledAt,
    })
    .from(patientPackages)
    .where(and(gte(patientPackages.createdAt, from), lt(patientPackages.createdAt, to)))

  return managerDashboardReceivables({
    appointments,
    walkIns,
    packages: packageRows,
  })
}

/**
 * Full receivables drill-down: same totals as the KPI card, plus one row per
 * unpaid appointment / walk-in / package sale in the window.
 */
export async function patientReceivablesDrilldownBetween(
  tx: Tx,
  from: Date,
  to: Date,
): Promise<DashboardReceivablesTotals & { rows: ReceivableDrilldownRow[] }> {
  const windowRecords = await loadWindowRecords(tx, from, to)

  const walkInInputs = windowRecords
    .filter((r) => r.appointmentId === null)
    .map((r) => ({
      id: r.id,
      amount: r.amount,
      discount: r.discount,
      paidAmount: r.paidAmount,
      patientId: r.patientId,
      patientName: r.patientName,
      patientCode: r.patientCode,
      patientPhone: r.patientPhone,
      itemName: r.serviceName,
      providerName: r.providerName,
      at: r.performedAt,
    }))

  const apptIds = [
    ...new Set(
      windowRecords
        .map((r) => r.appointmentId)
        .filter((id): id is string => id !== null),
    ),
  ]

  const appointmentInputs: ReceivableAppointmentRowInput[] = []

  if (apptIds.length > 0) {
    const [apptRows, allRecs, payRows] = await Promise.all([
      tx
        .select({
          id: appts.id,
          prepaid: appts.prepaidAmount,
          patientId: patients.id,
          patientName: patients.name,
          patientCode: patients.code,
          patientPhone: patients.phone,
          providerName: providers.name,
          startsAt: appts.startsAt,
        })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .leftJoin(providers, eq(providers.id, appts.providerId))
        .where(inArray(appts.id, apptIds)),
      tx
        .select({
          appointmentId: records.appointmentId,
          amount: records.amount,
          discount: records.discount,
          paidAmount: records.paidAmount,
          patientPackageId: records.patientPackageId,
          confirmedAt: records.confirmedAt,
          serviceName: services.name,
          providerName: providers.name,
          performedAt: records.performedAt,
        })
        .from(records)
        .innerJoin(services, eq(services.id, records.serviceId))
        .innerJoin(providers, eq(providers.id, records.providerId))
        .where(inArray(records.appointmentId, apptIds)),
      tx
        .select({
          appointmentId: payments.appointmentId,
          kind: payments.kind,
          amount: payments.amount,
        })
        .from(payments)
        .where(inArray(payments.appointmentId, apptIds)),
    ])

    const windowByAppt = new Map<string, WindowRecord[]>()
    for (const r of windowRecords) {
      if (!r.appointmentId) continue
      const list = windowByAppt.get(r.appointmentId) ?? []
      list.push(r)
      windowByAppt.set(r.appointmentId, list)
    }

    for (const a of apptRows) {
      const anchored = windowByAppt.get(a.id) ?? []
      const itemName = [...new Set(anchored.map((r) => r.serviceName))].join(" · ") || "خدمت"
      const at =
        anchored.reduce<Date | null>((best, r) => {
          if (!best || r.performedAt > best) return r.performedAt
          return best
        }, null) ?? a.startsAt
      const providerName =
        a.providerName ??
        anchored[0]?.providerName ??
        allRecs.find((r) => r.appointmentId === a.id)?.providerName ??
        null

      appointmentInputs.push({
        id: a.id,
        prepaidAmount: a.prepaid,
        patientId: a.patientId,
        patientName: a.patientName,
        patientCode: a.patientCode,
        patientPhone: a.patientPhone,
        itemName,
        providerName,
        at,
        services: allRecs
          .filter((r) => r.appointmentId === a.id)
          .map((r) => ({
            amount: r.amount,
            discount: r.discount,
            paidAmount: r.paidAmount,
            fromPackage: r.patientPackageId !== null,
            confirmed: r.confirmedAt !== null,
          })),
        payments: payRows
          .filter((p) => p.appointmentId === a.id)
          .map((p) => ({
            kind: p.kind as "payment" | "discount" | "refund",
            amount: p.amount,
          })),
      })
    }
  }

  const packageRows = await tx
    .select({
      id: patientPackages.id,
      priceAtSale: patientPackages.priceAtSale,
      paidAmount: patientPackages.paidAmount,
      canceledAt: patientPackages.canceledAt,
      createdAt: patientPackages.createdAt,
      patientId: patients.id,
      patientName: patients.name,
      patientCode: patients.code,
      patientPhone: patients.phone,
      packageName: packages.name,
    })
    .from(patientPackages)
    .innerJoin(patients, eq(patients.id, patientPackages.patientId))
    .innerJoin(packages, eq(packages.id, patientPackages.packageId))
    .where(and(gte(patientPackages.createdAt, from), lt(patientPackages.createdAt, to)))

  return buildReceivableDrilldown({
    appointments: appointmentInputs,
    walkIns: walkInInputs,
    packages: packageRows.map((p) => ({
      id: p.id,
      priceAtSale: p.priceAtSale,
      paidAmount: p.paidAmount,
      canceledAt: p.canceledAt,
      patientId: p.patientId,
      patientName: p.patientName,
      patientCode: p.patientCode,
      patientPhone: p.patientPhone,
      itemName: p.packageName ?? "دوره",
      providerName: null,
      at: p.createdAt,
    })),
  })
}

/** Lightweight SQL check used only in unit-style route smoke (optional). */
export function patientReceivablesWindowSql(from: Date, to: Date) {
  return sql`${records.performedAt} >= ${from} and ${records.performedAt} < ${to}`
}
