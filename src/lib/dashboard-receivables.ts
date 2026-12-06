/**
 * Manager-dashboard «طلب از بیماران» — display-only outstanding for the
 * dashboard window (LAZ-163 / LAZ-165). Reuses the cash `visitTotals`
 * remaining equation.
 *
 * Definition (window = half-open [from, to) on performed_at / package sale):
 * 1. Confirmed non-package services performed in the window → Σ visit remaining
 *    for their appointments (same prepaid + payments + record paid math as
 *    `/visits/outstanding` and patient history), plus walk-in
 *    `max(0, amount − discount − paidAmount)`.
 * 2. Packages sold in the window that are not canceled →
 *    `max(0, priceAtSale − paidAmount)` (same as patient file package debt).
 *
 * Cheque/credit package installments already increase `paidAmount`, so they are
 * not added a second time (would double-count). Deferred instruments with no
 * cleared/cashed flag stay out of this KPI.
 */

import { visitTotals, type VisitPaymentLine, type VisitServiceLine } from "@/lib/visit"

export type ReceivableAppointmentInput = {
  prepaidAmount?: number | null
  services: VisitServiceLine[]
  payments: VisitPaymentLine[]
}

export type ReceivableWalkInInput = {
  amount: number
  discount: number
  paidAmount: number
}

export type ReceivablePackageInput = {
  priceAtSale: number
  paidAmount: number
  canceledAt?: Date | string | null
}

export type DashboardReceivablesTotals = {
  /** Σ service + package outstanding — KPI «طلب از بیماران» */
  patientReceivables: number
  /** Confirmed-service remaining (visit math + walk-ins) */
  serviceOutstanding: number
  /** Uncanceled package sale balance in window */
  packageOutstanding: number
}

/** One unpaid line for the receivables drill-down (LAZ-165). */
export type ReceivableDrilldownRow = {
  id: string
  kind: "appointment" | "walk_in" | "package"
  patientId: string | null
  patientName: string | null
  patientCode: string | null
  /** Raw phone — API masks before JSON */
  patientPhone: string | null
  /** Service catalog name, walk-in service, or package name */
  itemName: string | null
  providerName: string | null
  /** ISO timestamp for Jalali display (performed_at / sale / starts_at) */
  at: string
  total: number
  paid: number
  remaining: number
  appointmentId: string | null
}

export type ReceivableAppointmentRowInput = ReceivableAppointmentInput & {
  id: string
  patientId: string
  patientName: string
  patientCode: string | null
  patientPhone: string | null
  /** Confirmed non-package service name(s) that anchored this visit in-window */
  itemName: string
  providerName: string | null
  at: Date | string
}

export type ReceivableWalkInRowInput = ReceivableWalkInInput & {
  id: string
  patientId: string
  patientName: string
  patientCode: string | null
  patientPhone: string | null
  itemName: string
  providerName: string | null
  at: Date | string
}

export type ReceivablePackageRowInput = ReceivablePackageInput & {
  id: string
  patientId: string
  patientName: string
  patientCode: string | null
  patientPhone: string | null
  itemName: string
  /** Packages have no provider on the sale row */
  providerName?: string | null
  at: Date | string
}

function isoOf(at: Date | string): string {
  return at instanceof Date ? at.toISOString() : new Date(at).toISOString()
}

/** Appointment / walk-in service outstanding for the window. */
export function serviceOutstandingOf(input: {
  appointments: readonly ReceivableAppointmentInput[]
  walkIns: readonly ReceivableWalkInInput[]
}): number {
  let sum = 0
  for (const a of input.appointments) {
    sum += visitTotals({
      prepaidAmount: a.prepaidAmount,
      services: a.services,
      payments: a.payments,
    }).remaining
  }
  for (const w of input.walkIns) {
    sum += Math.max(0, w.amount - w.discount - w.paidAmount)
  }
  return sum
}

/** Package sale remaining (canceled packages contribute 0). */
export function packageOutstandingOf(packages: readonly ReceivablePackageInput[]): number {
  let sum = 0
  for (const p of packages) {
    if (p.canceledAt) continue
    sum += Math.max(0, p.priceAtSale - p.paidAmount)
  }
  return sum
}

export function managerDashboardReceivables(input: {
  appointments: readonly ReceivableAppointmentInput[]
  walkIns: readonly ReceivableWalkInInput[]
  packages: readonly ReceivablePackageInput[]
}): DashboardReceivablesTotals {
  const serviceOutstanding = serviceOutstandingOf(input)
  const packageOutstanding = packageOutstandingOf(input.packages)
  return {
    patientReceivables: serviceOutstanding + packageOutstanding,
    serviceOutstanding,
    packageOutstanding,
  }
}

/**
 * Full unpaid rows for the drill-down page. Totals match
 * `managerDashboardReceivables` on the same inputs. Rows with remaining 0 are
 * omitted from the list but still contribute 0 to the totals math via the
 * shared helpers. Sorted remaining desc, then `at` desc, then `id`.
 */
export function buildReceivableDrilldown(input: {
  appointments: readonly ReceivableAppointmentRowInput[]
  walkIns: readonly ReceivableWalkInRowInput[]
  packages: readonly ReceivablePackageRowInput[]
}): DashboardReceivablesTotals & { rows: ReceivableDrilldownRow[] } {
  const totals = managerDashboardReceivables(input)
  const rows: ReceivableDrilldownRow[] = []

  for (const a of input.appointments) {
    const v = visitTotals({
      prepaidAmount: a.prepaidAmount,
      services: a.services,
      payments: a.payments,
    })
    if (v.remaining <= 0) continue
    rows.push({
      id: a.id,
      kind: "appointment",
      patientId: a.patientId,
      patientName: a.patientName,
      patientCode: a.patientCode,
      patientPhone: a.patientPhone,
      itemName: a.itemName,
      providerName: a.providerName,
      at: isoOf(a.at),
      total: v.total,
      paid: v.paid,
      remaining: v.remaining,
      appointmentId: a.id,
    })
  }

  for (const w of input.walkIns) {
    const total = Math.max(0, w.amount - w.discount)
    const paid = w.paidAmount
    const remaining = Math.max(0, total - paid)
    if (remaining <= 0) continue
    rows.push({
      id: w.id,
      kind: "walk_in",
      patientId: w.patientId,
      patientName: w.patientName,
      patientCode: w.patientCode,
      patientPhone: w.patientPhone,
      itemName: w.itemName,
      providerName: w.providerName,
      at: isoOf(w.at),
      total,
      paid,
      remaining,
      appointmentId: null,
    })
  }

  for (const p of input.packages) {
    if (p.canceledAt) continue
    const total = p.priceAtSale
    const paid = p.paidAmount
    const remaining = Math.max(0, total - paid)
    if (remaining <= 0) continue
    rows.push({
      id: p.id,
      kind: "package",
      patientId: p.patientId,
      patientName: p.patientName,
      patientCode: p.patientCode,
      patientPhone: p.patientPhone,
      itemName: p.itemName,
      providerName: p.providerName ?? null,
      at: isoOf(p.at),
      total,
      paid,
      remaining,
      appointmentId: null,
    })
  }

  rows.sort((a, b) => {
    if (b.remaining !== a.remaining) return b.remaining - a.remaining
    if (a.at !== b.at) return a.at < b.at ? 1 : -1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  return { ...totals, rows }
}
