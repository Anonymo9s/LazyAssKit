/**
 * Dual-write helpers for ص1 + ص6 facade — keep payments/package tables, also ledger rows.
 * Feature routes SHOULD call these helpers (not raw insertLedgerEntry) for till effects.
 */
import { and, eq, isNull, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import {
  appointmentBusinessDay,
  backfillKeyFor,
  insertLedgerEntry,
  PREPAID_IMPUTED_METHOD,
  type LedgerKind,
  type PaymentMethodName,
  voidLedgerBySource,
} from "@/lib/cash-ledger"

const ledger = schema.cashLedgerEntries

export async function dualWritePaymentLedger(
  tx: Tx,
  input: {
    tenantId: string
    paymentId: string
    appointmentId: string
    appointmentStartsAt: Date | string
    kind: LedgerKind
    method: PaymentMethodName | null
    amount: number
    requestKey?: string | null
    requestHash?: string | null
    dueDate?: string | null
    reference?: string | null
    note?: string | null
    createdBy?: string | null
    /** Override business day (manager move); default = appointment Tehran date */
    businessDay?: string
    /** ص5: still-closed day without reopen */
    lateEntry?: boolean
    lateReason?: string | null
  },
) {
  const businessDay = input.businessDay ?? appointmentBusinessDay(input.appointmentStartsAt)
  // D5.3: till-counting payment covers prepaid — void prepaid ledger so cutover
  // readers do not stack prepaid + payment for the same appointment.
  if (input.kind === "payment" || input.kind === "refund") {
    await voidLedgerBySource(tx, {
      tenantId: input.tenantId,
      source: "prepaid",
      sourceId: input.appointmentId,
      voidedBy: input.createdBy ?? null,
      voidReason: "covered by payment",
    })
  }
  return insertLedgerEntry(tx, {
    tenantId: input.tenantId,
    businessDay,
    kind: input.kind,
    method: input.method,
    amount: input.amount,
    appointmentId: input.appointmentId,
    source: "payments",
    sourceId: input.paymentId,
    requestKey: input.requestKey ?? null,
    requestHash: input.requestHash ?? null,
    backfillKey: backfillKeyFor("payments", input.paymentId),
    dueDate: input.dueDate ?? null,
    reference: input.reference ?? null,
    note: input.note ?? null,
    createdBy: input.createdBy ?? null,
    lateEntry: input.lateEntry === true,
    lateReason: input.lateReason ?? null,
  })
}

export async function dualWritePackagePaymentLedger(
  tx: Tx,
  input: {
    tenantId: string
    packagePaymentId: string
    patientPackageId: string
    businessDay: string
    kind: "payment" | "refund"
    method: PaymentMethodName
    amount: number
    requestKey?: string | null
    requestHash?: string | null
    dueDate?: string | null
    note?: string | null
    createdBy?: string | null
    lateEntry?: boolean
    lateReason?: string | null
  },
) {
  return insertLedgerEntry(tx, {
    tenantId: input.tenantId,
    businessDay: input.businessDay,
    kind: input.kind,
    method: input.method,
    amount: input.amount,
    patientPackageId: input.patientPackageId,
    source: "package_payments",
    sourceId: input.packagePaymentId,
    requestKey: input.requestKey ?? null,
    requestHash: input.requestHash ?? null,
    backfillKey: backfillKeyFor("package_payments", input.packagePaymentId),
    dueDate: input.dueDate ?? null,
    note: input.note ?? null,
    createdBy: input.createdBy ?? null,
    lateEntry: input.lateEntry === true,
    lateReason: input.lateReason ?? null,
  })
}

/**
 * ص6: amend package installment / refund on the ledger (void active + reinsert).
 * Idempotent under retry when amount/method/day unchanged (returns existing).
 */
export async function amendPackagePaymentLedger(
  tx: Tx,
  input: {
    tenantId: string
    packagePaymentId: string
    patientPackageId: string
    businessDay: string
    kind: "payment" | "refund"
    method: PaymentMethodName
    amount: number
    dueDate?: string | null
    note?: string | null
    createdBy?: string | null
    voidReason?: string
  },
) {
  const [existing] = await tx
    .select()
    .from(ledger)
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.source, "package_payments"),
        eq(ledger.sourceId, input.packagePaymentId),
        isNull(ledger.voidedAt),
      ),
    )
    .limit(1)
  if (
    existing &&
    existing.amount === input.amount &&
    existing.method === input.method &&
    existing.businessDay === input.businessDay &&
    (existing.dueDate ?? null) === (input.dueDate ?? null) &&
    (existing.note ?? null) === (input.note ?? null) &&
    existing.kind === input.kind
  ) {
    return { row: existing, created: false as const, amended: false as const }
  }
  await voidLedgerBySource(tx, {
    tenantId: input.tenantId,
    source: "package_payments",
    sourceId: input.packagePaymentId,
    voidedBy: input.createdBy ?? null,
    voidReason: input.voidReason ?? "package payment patched",
  })
  const result = await dualWritePackagePaymentLedger(tx, {
    tenantId: input.tenantId,
    packagePaymentId: input.packagePaymentId,
    patientPackageId: input.patientPackageId,
    businessDay: input.businessDay,
    kind: input.kind,
    method: input.method,
    amount: input.amount,
    dueDate: input.dueDate ?? null,
    note: input.note ?? null,
    createdBy: input.createdBy ?? null,
  })
  return { ...result, amended: true as const }
}

/** ص6: void active package_payments ledger row (delete / supersede). */
export async function voidPackagePaymentLedger(
  tx: Tx,
  input: {
    tenantId: string
    packagePaymentId: string
    voidedBy?: string | null
    voidReason: string
  },
) {
  return voidLedgerBySource(tx, {
    tenantId: input.tenantId,
    source: "package_payments",
    sourceId: input.packagePaymentId,
    voidedBy: input.voidedBy ?? null,
    voidReason: input.voidReason,
  })
}

/** Till enum method from free-text / optional paymentMethod (SR delete-move). */
export function tillMethodFromRecord(
  paymentMethod: string | null | undefined,
): PaymentMethodName {
  if (
    paymentMethod === "pos" ||
    paymentMethod === "cash" ||
    paymentMethod === "transfer" ||
    paymentMethod === "credit" ||
    paymentMethod === "cheque"
  ) {
    return paymentMethod
  }
  return "cash"
}

/** Bridge prepaid → ledger only when no payment/service_record till rows (D5.3). */
export async function bridgePrepaidLedger(
  tx: Tx,
  input: {
    tenantId: string
    appointmentId: string
    appointmentStartsAt: Date | string
    prepaidAmount: number
    status: string
    createdBy?: string | null
    method?: PaymentMethodName
  },
) {
  if (input.prepaidAmount <= 0 || input.status === "canceled") {
    // Void any active prepaid ledger if amount cleared / canceled
    await voidLedgerBySource(tx, {
      tenantId: input.tenantId,
      source: "prepaid",
      sourceId: input.appointmentId,
      voidedBy: input.createdBy ?? null,
      voidReason: input.status === "canceled" ? "appointment canceled" : "prepaid cleared",
    })
    return { created: false as const, skipped: true as const }
  }

  const payments = schema.payments
  const records = schema.serviceRecords
  const [payCount] = await tx
    .select({ n: sql<string>`count(*)` })
    .from(payments)
    .where(
      and(
        eq(payments.appointmentId, input.appointmentId),
        sql`${payments.kind} in ('payment', 'refund')`,
      ),
    )
  const [recCount] = await tx
    .select({ n: sql<string>`count(*)` })
    .from(records)
    .where(
      and(
        eq(records.appointmentId, input.appointmentId),
        isNull(records.patientPackageId),
        sql`${records.paidAmount} > 0`,
      ),
    )
  if (Number(payCount?.n ?? 0) > 0 || Number(recCount?.n ?? 0) > 0) {
    await voidLedgerBySource(tx, {
      tenantId: input.tenantId,
      source: "prepaid",
      sourceId: input.appointmentId,
      voidedBy: input.createdBy ?? null,
      voidReason: "covered by payment or service record",
    })
    return { created: false as const, skipped: true as const, reason: "covered" as const }
  }

  const method = input.method ?? PREPAID_IMPUTED_METHOD
  const businessDay = appointmentBusinessDay(input.appointmentStartsAt)
  const [existing] = await tx
    .select()
    .from(ledger)
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.source, "prepaid"),
        eq(ledger.sourceId, input.appointmentId),
        isNull(ledger.voidedAt),
      ),
    )
    .limit(1)
  if (existing) {
    if (existing.amount === input.prepaidAmount && existing.businessDay === businessDay) {
      return { row: existing, created: false as const, skipped: false as const }
    }
    const [row] = await tx
      .update(ledger)
      .set({
        amount: input.prepaidAmount,
        method,
        businessDay,
        note: input.method ? existing.note : `imputed method=${method}`,
        updatedAt: new Date(),
      })
      .where(eq(ledger.id, existing.id))
      .returning()
    return { row: row!, created: false as const, skipped: false as const }
  }

  const result = await insertLedgerEntry(tx, {
    tenantId: input.tenantId,
    businessDay,
    kind: "payment",
    method,
    amount: input.prepaidAmount,
    appointmentId: input.appointmentId,
    source: "prepaid",
    sourceId: input.appointmentId,
    backfillKey: backfillKeyFor("prepaid", input.appointmentId),
    note: input.method ? null : `imputed method=${method}`,
    createdBy: input.createdBy ?? null,
  })
  return { ...result, skipped: false as const }
}

export async function bridgeServiceRecordPaidLedger(
  tx: Tx,
  input: {
    tenantId: string
    serviceRecordId: string
    paidAmount: number
    paymentMethod?: string | null
    appointmentId?: string | null
    appointmentStartsAt?: Date | string | null
    performedAt: Date | string
    createdBy?: string | null
  },
) {
  if (input.paidAmount <= 0) {
    await voidLedgerBySource(tx, {
      tenantId: input.tenantId,
      source: "service_record",
      sourceId: input.serviceRecordId,
      voidedBy: input.createdBy ?? null,
      voidReason: "record paid cleared",
    })
    return { created: false as const }
  }

  const methodRaw = input.paymentMethod
  const method = (
    methodRaw === "pos" ||
    methodRaw === "cash" ||
    methodRaw === "transfer" ||
    methodRaw === "credit" ||
    methodRaw === "cheque"
      ? methodRaw
      : PREPAID_IMPUTED_METHOD
  ) as PaymentMethodName

  const businessDay =
    input.appointmentId && input.appointmentStartsAt
      ? appointmentBusinessDay(input.appointmentStartsAt)
      : appointmentBusinessDay(input.performedAt)

  if (input.appointmentId) {
    await voidLedgerBySource(tx, {
      tenantId: input.tenantId,
      source: "prepaid",
      sourceId: input.appointmentId,
      voidedBy: input.createdBy ?? null,
      voidReason: "covered by service record paid",
    })
  }

  const [existing] = await tx
    .select()
    .from(ledger)
    .where(
      and(
        eq(ledger.tenantId, input.tenantId),
        eq(ledger.source, "service_record"),
        eq(ledger.sourceId, input.serviceRecordId),
        isNull(ledger.voidedAt),
      ),
    )
    .limit(1)
  if (existing) {
    const [row] = await tx
      .update(ledger)
      .set({
        amount: input.paidAmount,
        method,
        businessDay,
        appointmentId: input.appointmentId ?? null,
        note: methodRaw ? existing.note : `imputed method=${method}`,
        updatedAt: new Date(),
      })
      .where(eq(ledger.id, existing.id))
      .returning()
    return { row: row!, created: false as const }
  }

  return insertLedgerEntry(tx, {
    tenantId: input.tenantId,
    businessDay,
    kind: "payment",
    method,
    amount: input.paidAmount,
    appointmentId: input.appointmentId ?? null,
    serviceRecordId: input.serviceRecordId,
    source: "service_record",
    sourceId: input.serviceRecordId,
    backfillKey: backfillKeyFor("service_record", input.serviceRecordId),
    note: methodRaw ? null : `imputed method=${method}`,
    createdBy: input.createdBy ?? null,
  })
}

export { voidLedgerBySource, ledger }
