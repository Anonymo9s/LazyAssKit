/**
 * Patient clinic wallet (T-21). Balance = SUM(signed amounts).
 * Flag OFF ⇒ callers reject; helpers assert enabled.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { insertLedgerEntry, type PaymentMethodName } from "@/lib/cash-ledger"
import { tehranIsoDate } from "@/lib/date"
import {
  canReadWalletBalance,
  canWriteWalletKind,
  walletKindRequiresReason,
  type WalletWriteKind,
} from "@/lib/patient-wallet-auth"
import type { SessionPayload } from "@/lib/session"
import { visitTotals, type VisitPaymentLine, type VisitServiceLine } from "@/lib/visit"

const entries = schema.patientWalletEntries
const patients = schema.patients
const appointments = schema.appointments

export type PatientWalletKind = WalletWriteKind

/**
 * ON only when walletEnabledAt parses as a real timestamp ≤ now.
 * `false` / `0` / garbage / future → OFF.
 * `WALLET_ENABLED` env may force ON only outside production (test/dev).
 */
export function isWalletEnabled(config?: unknown): boolean {
  // Test/dev only — never honor WALLET_ENABLED in production.
  if (
    process.env.NODE_ENV !== "production" &&
    (process.env.WALLET_ENABLED === "1" || process.env.WALLET_ENABLED === "true")
  ) {
    return true
  }
  if (!config || typeof config !== "object") return false
  const raw = (config as Record<string, unknown>).walletEnabledAt
  if (raw === false || raw === 0 || raw === "0" || raw === "false") return false
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw
    return ms <= Date.now()
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed || trimmed === "0" || trimmed.toLowerCase() === "false") return false
    const ms = Date.parse(trimmed)
    if (Number.isNaN(ms)) return false
    return ms <= Date.now()
  }
  return false
}

export function signedAmountForKind(kind: PatientWalletKind, absoluteRials: number): number {
  if (!Number.isInteger(absoluteRials) || absoluteRials <= 0) {
    throw new HttpError(400, "مبلغ کیف پول باید عدد صحیح مثبت باشد")
  }
  switch (kind) {
    case "topup":
    case "transfer_in":
      return absoluteRials
    case "apply":
    case "refund":
    case "forfeit":
    case "transfer_out":
      return -absoluteRials
    case "adjust":
      throw new HttpError(400, "برای تعدیل مبلغ علامت‌دار بفرستید")
  }
}

export function balanceFromAmounts(amounts: number[]): number {
  return amounts.reduce((s, a) => s + a, 0)
}

export { walletAvailableAmount } from "@/lib/patient-wallet-math"

/** Lock patients in ascending id order (deadlock-safe for transfers). */
export async function lockPatients(tx: Tx, patientIds: string[]): Promise<void> {
  const ids = [...new Set(patientIds)].sort()
  if (ids.length === 0) return
  const rows = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(inArray(patients.id, ids))
    .orderBy(asc(patients.id))
    .for("update")
  if (rows.length !== ids.length) throw new HttpError(404, "بیمار پیدا نشد")
}

export async function walletBalance(tx: Tx, patientId: string): Promise<number> {
  const [row] = await tx
    .select({ balance: sql<number>`coalesce(sum(${entries.amount}), 0)::bigint` })
    .from(entries)
    .where(eq(entries.patientId, patientId))
  return Number(row?.balance ?? 0)
}

export type WalletWriteInput = {
  tenantId: string
  patientId: string
  kind: PatientWalletKind
  /** Absolute rials for directional kinds; signed non-zero for adjust */
  amount: number
  appointmentId?: string | null
  visitId?: string | null
  reason?: string | null
  idempotencyKey: string
  createdBy: string | null
  session: Pick<SessionPayload, "role" | "uid">
  method?: PaymentMethodName | null
  businessDay?: string | null
  walletEnabled: boolean
  /** Extra patient ids to lock with this write (transfers). */
  alsoLockPatientIds?: string[]
  /**
   * Optional visit lines for apply remaining check (when not loading from DB).
   * If omitted on apply, remaining is loaded from appointment + services/payments.
   */
  visitServices?: VisitServiceLine[]
  visitPayments?: VisitPaymentLine[]
  visitPrepaidAmount?: number | null
  visitLedgerPaidNet?: number | null
  skipVisitRemainingCheck?: boolean
  /**
   * Cutover-only: legacy deposit money already hit the till via `deposit:`.
   * Skip wallet_topup / wallet_refund cash dual-write.
   */
  skipCashLedger?: boolean
  /** ص0/ص5 late till flags for dual-written cash rows */
  lateEntry?: boolean
  lateReason?: string | null
  /**
   * Trusted payment-PATCH reconcile: secretary/manager may append one adjust
   * for a deposit-rail amount edit (already authorized at the payment boundary).
   */
  reconcileFromPaymentEdit?: boolean
}

async function assertAppointmentBelongsToPatient(
  tx: Tx,
  appointmentId: string,
  patientId: string,
) {
  const [row] = await tx
    .select({ id: appointments.id, patientId: appointments.patientId })
    .from(appointments)
    .where(eq(appointments.id, appointmentId))
    .limit(1)
  if (!row) throw new HttpError(404, "نوبت پیدا نشد")
  if (row.patientId !== patientId) {
    throw new HttpError(409, "نوبت متعلق به این بیمار نیست", "wallet_earmark_mismatch")
  }
}

async function assertApplyVisit(
  tx: Tx,
  input: WalletWriteInput,
  applyAbs: number,
) {
  const visitId = input.visitId!
  const [visit] = await tx
    .select({
      id: appointments.id,
      patientId: appointments.patientId,
      prepaidAmount: appointments.prepaidAmount,
    })
    .from(appointments)
    .where(eq(appointments.id, visitId))
    .limit(1)
  if (!visit) throw new HttpError(404, "ویزیت پیدا نشد")
  if (visit.patientId !== input.patientId) {
    throw new HttpError(409, "ویزیت متعلق به این بیمار نیست", "wallet_visit_mismatch")
  }
  if (input.skipVisitRemainingCheck) return

  let services = input.visitServices
  let payments = input.visitPayments
  const prepaid = input.visitPrepaidAmount ?? visit.prepaidAmount
  const ledgerPaidNet = input.visitLedgerPaidNet ?? null

  if (!services || !payments) {
    const serviceRows = await tx
      .select({
        amount: schema.serviceRecords.amount,
        discount: schema.serviceRecords.discount,
        paidAmount: schema.serviceRecords.paidAmount,
        patientPackageId: schema.serviceRecords.patientPackageId,
        confirmedAt: schema.serviceRecords.confirmedAt,
      })
      .from(schema.serviceRecords)
      .where(eq(schema.serviceRecords.appointmentId, visitId))
    const paymentRows = await tx
      .select({
        kind: schema.payments.kind,
        amount: schema.payments.amount,
        reference: schema.payments.reference,
      })
      .from(schema.payments)
      .where(eq(schema.payments.appointmentId, visitId))
    services = serviceRows.map((x) => ({
      amount: x.amount,
      discount: x.discount,
      paidAmount: x.paidAmount,
      fromPackage: x.patientPackageId !== null,
      confirmed: x.confirmedAt !== null,
    }))
    payments = paymentRows.map((x) => ({
      kind: x.kind as VisitPaymentLine["kind"],
      amount: x.amount,
      reference: x.reference,
    }))
  }

  const alreadyApplied = await sumWalletAppliedForVisit(tx, visitId)
  const totals = visitTotals({
    prepaidAmount: prepaid,
    services,
    payments,
    ledgerPaidNet,
    walletApplied: alreadyApplied,
  })
  if (applyAbs > totals.remaining) {
    throw new HttpError(409, "مبلغ اعمال از ماندهٔ ویزیت بیشتر است", "wallet_apply_exceeds_remaining")
  }
}

export async function writeWalletEntry(tx: Tx, input: WalletWriteInput) {
  if (!input.walletEnabled) {
    throw new HttpError(409, "کیف پول برای این کلینیک فعال نیست", "wallet_disabled")
  }
  const paymentEditAdjust =
    input.reconcileFromPaymentEdit === true &&
    input.kind === "adjust" &&
    input.session.uid !== null &&
    (input.session.role === "management" || input.session.role === "secretary")
  if (!paymentEditAdjust && !canWriteWalletKind(input.session, input.kind)) {
    throw new HttpError(403, "دسترسی لازم را ندارید")
  }
  if (
    (walletKindRequiresReason(input.kind) || paymentEditAdjust) &&
    !(input.reason && input.reason.trim())
  ) {
    throw new HttpError(400, "دلیل برای این عملیات الزامی است")
  }

  const signed =
    input.kind === "adjust"
      ? (() => {
          if (!Number.isInteger(input.amount) || input.amount === 0) {
            throw new HttpError(400, "مبلغ تعدیل باید عدد صحیح غیرصفر باشد")
          }
          return input.amount
        })()
      : signedAmountForKind(input.kind, input.amount)

  if (input.kind === "apply" && !input.visitId) {
    throw new HttpError(400, "اعمال کیف پول به ویزیت نیاز به شناسه ویزیت دارد")
  }
  if ((input.kind === "topup" || input.kind === "refund") && !input.method) {
    throw new HttpError(400, "روش پرداخت برای شارژ/استرداد کیف پول الزامی است")
  }

  const [existing] = await tx
    .select()
    .from(entries)
    .where(
      and(eq(entries.tenantId, input.tenantId), eq(entries.idempotencyKey, input.idempotencyKey)),
    )
    .limit(1)
  if (existing) {
    if (existing.patientId !== input.patientId) {
      throw new HttpError(409, "کلید تکرار برای بیمار دیگری استفاده شده", "wallet_idempotency_conflict")
    }
    return { entry: existing, created: false as const }
  }

  const lockIds = [input.patientId, ...(input.alsoLockPatientIds ?? [])]
  await lockPatients(tx, lockIds)

  if (input.appointmentId) {
    await assertAppointmentBelongsToPatient(tx, input.appointmentId, input.patientId)
  }
  if (input.kind === "apply") {
    await assertApplyVisit(tx, input, Math.abs(signed))
  }

  const balance = await walletBalance(tx, input.patientId)
  if (signed < 0 && balance + signed < 0) {
    throw new HttpError(409, "موجودی کیف پول کافی نیست", "wallet_insufficient")
  }

  const inserted = await tx
    .insert(entries)
    .values({
      tenantId: input.tenantId,
      patientId: input.patientId,
      kind: input.kind,
      amount: signed,
      appointmentId: input.appointmentId ?? null,
      visitId: input.visitId ?? null,
      reason: input.reason?.trim() || null,
      createdBy: input.createdBy,
      idempotencyKey: input.idempotencyKey,
    })
    .onConflictDoNothing()
    .returning()

  if (!inserted[0]) {
    const [again] = await tx
      .select()
      .from(entries)
      .where(
        and(eq(entries.tenantId, input.tenantId), eq(entries.idempotencyKey, input.idempotencyKey)),
      )
      .limit(1)
    if (again) {
      if (again.patientId !== input.patientId) {
        throw new HttpError(409, "کلید تکرار برای بیمار دیگری استفاده شده", "wallet_idempotency_conflict")
      }
      return { entry: again, created: false as const }
    }
    throw new HttpError(500, "ثبت کیف پول ناموفق بود")
  }

  const entry = inserted[0]
  const abs = Math.abs(signed)
  const businessDay = input.businessDay ?? tehranIsoDate(new Date())

  if (input.skipCashLedger && input.kind !== "topup") {
    throw new HttpError(500, "skipCashLedger فقط برای topup مهاجرت مجاز است")
  }

  if (!input.skipCashLedger && input.kind === "topup") {
    await insertLedgerEntry(tx, {
      tenantId: input.tenantId,
      businessDay,
      kind: "payment",
      method: input.method!,
      amount: abs,
      appointmentId: input.appointmentId ?? null,
      source: "wallet_topup",
      sourceId: entry.id,
      backfillKey: `wallet_topup:${entry.id}`,
      requestKey: input.idempotencyKey,
      requestHash: `wallet_topup:${input.idempotencyKey}`,
      note: input.reason ?? null,
      createdBy: input.createdBy,
      lateEntry: input.lateEntry === true,
      lateReason: input.lateEntry ? (input.lateReason ?? null) : null,
    })
  } else if (!input.skipCashLedger && input.kind === "refund") {
    await insertLedgerEntry(tx, {
      tenantId: input.tenantId,
      businessDay,
      kind: "refund",
      method: input.method!,
      amount: abs,
      appointmentId: input.appointmentId ?? null,
      source: "wallet_refund",
      sourceId: entry.id,
      backfillKey: `wallet_refund:${entry.id}`,
      requestKey: input.idempotencyKey,
      requestHash: `wallet_refund:${input.idempotencyKey}`,
      note: input.reason ?? null,
      createdBy: input.createdBy,
      lateEntry: input.lateEntry === true,
      lateReason: input.lateEntry ? (input.lateReason ?? null) : null,
    })
  }

  return { entry, created: true as const }
}

/**
 * Clear earmarks on cancel/decision/lower — money stays.
 * Only unlink topup rows; refund/forfeit/apply keep appointmentId for audit.
 */
export async function clearWalletEarmarksOnCancel(
  tx: Tx,
  input: { appointmentId: string; walletEnabled: boolean },
): Promise<number> {
  if (!input.walletEnabled) return 0
  const updated = await tx
    .update(entries)
    .set({ appointmentId: null })
    .where(and(eq(entries.appointmentId, input.appointmentId), eq(entries.kind, "topup")))
    .returning({ id: entries.id })
  return updated.length
}

export async function readWalletBalanceForSession(
  tx: Tx,
  input: {
    patientId: string
    session: Pick<SessionPayload, "role" | "uid">
    walletEnabled: boolean
  },
): Promise<number> {
  if (!input.walletEnabled) {
    throw new HttpError(409, "کیف پول برای این کلینیک فعال نیست", "wallet_disabled")
  }
  if (!canReadWalletBalance(input.session)) {
    throw new HttpError(403, "دسترسی لازم را ندارید")
  }
  return walletBalance(tx, input.patientId)
}

export async function sumWalletAppliedForVisit(tx: Tx, visitId: string): Promise<number> {
  const [row] = await tx
    .select({
      total: sql<number>`coalesce(sum(abs(${entries.amount})), 0)::bigint`,
    })
    .from(entries)
    .where(and(eq(entries.visitId, visitId), eq(entries.kind, "apply")))
  return Number(row?.total ?? 0)
}

export async function sumEarmarkedTopupForAppointment(
  tx: Tx,
  appointmentId: string,
): Promise<number> {
  const [row] = await tx
    .select({
      total: sql<number>`coalesce(sum(${entries.amount}), 0)::bigint`,
    })
    .from(entries)
    .where(and(eq(entries.appointmentId, appointmentId), eq(entries.kind, "topup")))
  return Number(row?.total ?? 0)
}
