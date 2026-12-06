/**
 * Shared till ledger (ص1): single source of truth after cutover.
 * Dual-write always; till readers switch only when cutover flag is on.
 */
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { tehranIsoDate } from "@/lib/date"
import type { MethodTotals } from "@/lib/cash-day"

export type LedgerSource =
  | "payments"
  | "package_payments"
  | "prepaid"
  | "service_record"
  | "manual"
  | "wallet_topup"
  | "wallet_refund"

export type LedgerKind = "payment" | "discount" | "refund"

export type PaymentMethodName = "pos" | "cash" | "transfer" | "credit" | "cheque"

/** Imputed method for prepaid-only backfill / bridge when UI has none (D9). */
export const PREPAID_IMPUTED_METHOD: PaymentMethodName = "cash"

const ledger = schema.cashLedgerEntries

/** Tenant config / env cutover — default OFF until owner flips after shadow-compare. */
export function isCashLedgerCutover(config?: unknown): boolean {
  if (process.env.CASH_LEDGER_CUTOVER === "1" || process.env.CASH_LEDGER_CUTOVER === "true") {
    return true
  }
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).cashLedgerCutoverAt
  if (raw === true || raw === 1 || raw === "1" || raw === "true") return true
  if (typeof raw === "string" && raw.trim().length > 0) return true
  return false
}

export function backfillKeyFor(source: LedgerSource, sourceId: string): string {
  switch (source) {
    case "payments":
      return `payments:${sourceId}`
    case "package_payments":
      return `package_payments:${sourceId}`
    case "prepaid":
      return `prepaid:${sourceId}`
    case "service_record":
      return `service_record_paid:${sourceId}`
    case "wallet_topup":
      return `wallet_topup:${sourceId}`
    case "wallet_refund":
      return `wallet_refund:${sourceId}`
    default:
      return `manual:${sourceId}`
  }
}

export type InsertLedgerInput = {
  tenantId: string
  businessDay: string
  kind: LedgerKind
  method: PaymentMethodName | null
  amount: number
  appointmentId?: string | null
  patientPackageId?: string | null
  serviceRecordId?: string | null
  source: LedgerSource
  sourceId?: string | null
  requestKey?: string | null
  requestHash?: string | null
  backfillKey?: string | null
  dueDate?: string | null
  reference?: string | null
  note?: string | null
  createdBy?: string | null
  /** ص5: posted onto a still-closed day without reopen */
  lateEntry?: boolean
  lateReason?: string | null
}

/**
 * Idempotent insert: conflict on request_key, backfill_key, or active
 * (source, source_id) returns the existing active row (no second till amount).
 */
export async function insertLedgerEntry(tx: Tx, input: InsertLedgerInput) {
  if (input.amount <= 0) throw new Error("ledger amount must be positive")
  if ((input.kind === "discount") !== (input.method == null)) {
    throw new Error("ledger method must match kind")
  }

  const values = {
    tenantId: input.tenantId,
    businessDay: input.businessDay,
    kind: input.kind,
    method: input.method,
    amount: input.amount,
    appointmentId: input.appointmentId ?? null,
    patientPackageId: input.patientPackageId ?? null,
    serviceRecordId: input.serviceRecordId ?? null,
    source: input.source,
    sourceId: input.sourceId ?? null,
    requestKey: input.requestKey ?? null,
    requestHash: input.requestHash ?? null,
    backfillKey: input.backfillKey ?? null,
    dueDate: input.dueDate ?? null,
    reference: input.reference ?? null,
    note: input.note ?? null,
    createdBy: input.createdBy ?? null,
    lateEntry: input.lateEntry === true,
    lateReason: input.lateEntry ? (input.lateReason ?? null) : null,
  }

  const inserted = await tx
    .insert(ledger)
    .values(values)
    .onConflictDoNothing()
    .returning()
  if (inserted[0]) return { row: inserted[0], created: true as const }

  // Resolve existing by the most specific unique that could have collided
  if (input.requestKey) {
    const [row] = await tx
      .select()
      .from(ledger)
      .where(and(eq(ledger.tenantId, input.tenantId), eq(ledger.requestKey, input.requestKey)))
      .limit(1)
    if (row && !row.voidedAt) return { row, created: false as const }
    if (row?.voidedAt) {
      // Legacy void kept request_key; free it so a superseding insert can proceed
      await tx
        .update(ledger)
        .set({ requestKey: null, requestHash: null, backfillKey: null, updatedAt: new Date() })
        .where(eq(ledger.id, row.id))
      const retry = await tx.insert(ledger).values(values).onConflictDoNothing().returning()
      if (retry[0]) return { row: retry[0], created: true as const }
    }
  }
  if (input.backfillKey) {
    const [row] = await tx
      .select()
      .from(ledger)
      .where(and(eq(ledger.tenantId, input.tenantId), eq(ledger.backfillKey, input.backfillKey)))
      .limit(1)
    if (row && !row.voidedAt) return { row, created: false as const }
    if (row?.voidedAt) {
      await tx
        .update(ledger)
        .set({ requestKey: null, requestHash: null, backfillKey: null, updatedAt: new Date() })
        .where(eq(ledger.id, row.id))
      const retry = await tx.insert(ledger).values(values).onConflictDoNothing().returning()
      if (retry[0]) return { row: retry[0], created: true as const }
    }
  }
  if (input.sourceId) {
    const [row] = await tx
      .select()
      .from(ledger)
      .where(
        and(
          eq(ledger.tenantId, input.tenantId),
          eq(ledger.source, input.source),
          eq(ledger.sourceId, input.sourceId),
          isNull(ledger.voidedAt),
        ),
      )
      .limit(1)
    if (row) return { row, created: false as const }
  }
  // Race: conflict on partial unique without matching filters — re-select broadly
  throw new Error("ledger insert conflict without resolvable existing row")
}

export async function voidLedgerBySource(
  tx: Tx,
  input: {
    tenantId: string
    source: LedgerSource
    sourceId: string
    voidedBy?: string | null
    voidReason: string
  },
) {
  const [row] = await tx
    .update(ledger)
    .set({
      voidedAt: new Date(),
      voidedBy: input.voidedBy ?? null,
      voidReason: input.voidReason,
      // Free unique keys so a superseding active row can reuse them
      backfillKey: null,
      requestKey: null,
      requestHash: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.source, input.source),
        eq(ledger.sourceId, input.sourceId),
        isNull(ledger.voidedAt),
      ),
    )
    .returning()
  return row ?? null
}

export async function restampLedgerBusinessDayForAppointment(
  tx: Tx,
  input: { tenantId: string; appointmentId: string; businessDay: string },
) {
  await tx
    .update(ledger)
    .set({ businessDay: input.businessDay, updatedAt: new Date() })
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.appointmentId, input.appointmentId),
        isNull(ledger.voidedAt),
      ),
    )
}

export async function restampLedgerBusinessDayByPaymentSource(
  tx: Tx,
  input: { tenantId: string; paymentId: string; businessDay: string },
) {
  await tx
    .update(ledger)
    .set({ businessDay: input.businessDay, updatedAt: new Date() })
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.source, "payments"),
        eq(ledger.sourceId, input.paymentId),
        isNull(ledger.voidedAt),
      ),
    )
}

/** Appointment Tehran calendar date for linked rows (Owner). */
export function appointmentBusinessDay(startsAt: Date | string): string {
  return tehranIsoDate(startsAt)
}

/** Wallet cash rows must not count as visit paid (only apply does). */
export function ledgerSourceCountsTowardVisitPaid(source: string): boolean {
  return source !== "wallet_topup" && source !== "wallet_refund"
}

/**
 * Net payment−refund for one appointment from active ledger rows.
 * Excludes wallet_topup / wallet_refund — those are patient credit / cash-out;
 * visit remaining drops only via wallet apply (`walletApplied`).
 */
export async function ledgerPaidNetForAppointment(
  tx: Tx,
  tenantId: string,
  appointmentId: string,
): Promise<number> {
  const [row] = await tx
    .select({
      net: sql<string>`coalesce(sum(case when ${ledger.kind} = 'refund' then -${ledger.amount} when ${ledger.kind} = 'payment' then ${ledger.amount} else 0 end), 0)`,
    })
    .from(ledger)
    .where(
      and(
        eq(ledger.tenantId, tenantId),
        eq(ledger.appointmentId, appointmentId),
        isNull(ledger.voidedAt),
        sql`${ledger.source} not in ('wallet_topup', 'wallet_refund')`,
      ),
    )
  return Number(row?.net ?? 0)
}

/**
 * Till received from active ledger rows for [from, to).
 * Cheque/credit excluded from drawer cash (same as legacy received).
 */
export async function receivedBetweenLedger(
  tx: Tx,
  from: Date,
  to: Date,
): Promise<{ byMethod: MethodTotals; recordPaid: number; prepaid: number; received: number }> {
  const byMethod: MethodTotals = { pos: 0, cash: 0, transfer: 0, cheque: 0, credit: 0 }
  const fromDay = tehranIsoDate(from)
  const toDay = tehranIsoDate(to)
  // business_day is a date; window is half-open [fromDay, toDay) in Tehran dates
  // when from/to are day midnights. Prefer comparing business_day to ISO dates.
  const rows = await tx
    .select({
      method: ledger.method,
      kind: ledger.kind,
      source: ledger.source,
      net: sql<string>`coalesce(sum(case when ${ledger.kind} = 'refund' then -${ledger.amount} else ${ledger.amount} end), 0)`,
    })
    .from(ledger)
    .where(
      and(
        gte(ledger.businessDay, fromDay),
        lt(ledger.businessDay, toDay),
        isNull(ledger.voidedAt),
        sql`${ledger.kind} in ('payment', 'refund')`,
      ),
    )
    .groupBy(ledger.method, ledger.kind, ledger.source)

  // Re-aggregate by method only (ignore kind/source grouping for totals)
  const methodRows = await tx
    .select({
      method: ledger.method,
      source: ledger.source,
      net: sql<string>`coalesce(sum(case when ${ledger.kind} = 'refund' then -${ledger.amount} else ${ledger.amount} end), 0)`,
    })
    .from(ledger)
    .where(
      and(
        gte(ledger.businessDay, fromDay),
        lt(ledger.businessDay, toDay),
        isNull(ledger.voidedAt),
        sql`${ledger.kind} in ('payment', 'refund')`,
      ),
    )
    .groupBy(ledger.method, ledger.source)

  let recordPaid = 0
  let prepaid = 0
  for (const r of methodRows) {
    const n = Number(r.net)
    if (r.source === "prepaid") {
      prepaid += n
      if (r.method && r.method in byMethod) byMethod[r.method as keyof MethodTotals] += n
      continue
    }
    if (r.source === "service_record") {
      recordPaid += n
      if (r.method && r.method in byMethod) byMethod[r.method as keyof MethodTotals] += n
      continue
    }
    if (r.method && r.method in byMethod) byMethod[r.method as keyof MethodTotals] += n
  }

  // Drawer received: pos+cash+transfer only (cheque/credit not drawer cash)
  // Include prepaid + recordPaid that landed as method-bearing payment rows
  // already in byMethod — so don't add prepaid/recordPaid again on top.
  void rows
  const received = byMethod.pos + byMethod.cash + byMethod.transfer
  return { byMethod, recordPaid, prepaid, received }
}
