// دفتر دریافتیِ دوره (v1.30) — هر قسط یک ردیف: تاریخ، روش، مبلغ، ثبت‌کننده.
//
// پیش از این PATCH یک عددِ «کل دریافتی» را بازنویسی می‌کرد و کلینیک نمی‌توانست
// بگوید «قسط دوم کِی و با چه روشی گرفته شد». PATCH برای اصلاحِ مدیر می‌ماند؛
// مسیرِ عادیِ ثبت قسط این‌جاست و `paid_amount` را هم‌زمان جلو می‌برد.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { paymentRequest, lockPaymentRequest, assertPaymentReplay } from "@/lib/payment-request"
import { packagePaymentCreateSchema } from "@/lib/schemas"
import { ownerScope, ownerWriteScope } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"
import { packageSettlementAt } from "@/lib/settlement"
import { assertPeriodsOpen } from "@/lib/settlement-db"
import {
  assertDeskLateCashDay,
  cashDayInstant,
  lockCashDay,
  resolveClosedDayWrite,
} from "@/lib/cash-day"
import { isCashLateEntry } from "@/lib/cash-late-entry"
import { tehranIsoDate } from "@/lib/date"
import { assertPatientFileAllowsClinical } from "@/lib/patient-file-guard"
import { isDeferredMethod } from "@/lib/visit-types"

const patientPackages = schema.patientPackages
const packagePayments = schema.packagePayments
const patients = schema.patients
const tenants = schema.tenants
const users = schema.users

/** قسط‌های یک دوره — برای فهرست «دریافتی‌ها» در پروندهٔ بیمار */
export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const rows = await withTenant(session.tid, (tx) =>
      tx
        .select({
          id: packagePayments.id,
          amount: packagePayments.amount,
          method: packagePayments.method,
          dueDate: packagePayments.dueDate,
          kind: packagePayments.kind,
          note: packagePayments.note,
          createdByName: users.name,
          createdAt: packagePayments.createdAt,
        })
        .from(packagePayments)
        .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
        .innerJoin(patients, eq(patients.id, patientPackages.patientId))
        .leftJoin(users, eq(users.id, packagePayments.createdBy))
        .where(
          and(eq(packagePayments.patientPackageId, id), ownerScope(session, patients.originLineId)),
        )
        .orderBy(packagePayments.createdAt),
    )
    return NextResponse.json(rows, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  ["management", "secretary", "sales"],
)

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = packagePaymentCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    try {
      const retry = paymentRequest(request, { patientPackageId: id, ...body })
      const row = await withTenant(session.tid, async (tx) => {
        if (retry) {
          await lockPaymentRequest(tx, session.tid, "package-payment", retry.key)
          const [previous] = await tx.select().from(packagePayments).where(eq(packagePayments.requestKey, retry.key)).limit(1)
          if (previous) { assertPaymentReplay(previous, retry.hash, session.uid); return previous }
        }
        // روزِ صندوق (ص0) — همان قاعدهٔ `POST /payments`: منشی تا ۷ روز عقب با
        // دلیل؛ قدیمی‌تر مدیر. قفلِ روز پیش از قفلِ ردیف دوره.
        const today = tehranIsoDate(new Date())
        const cashDay = body.cashDay ?? today
        const manager = isHumanManager(session)
        const deskWhy = assertDeskLateCashDay({
          cashDay,
          today,
          manager,
          lateReason: body.lateReason,
        })
        await lockCashDay(tx, session.tid, cashDay, true)
        const [tenantCfg] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
        const closedWrite = await resolveClosedDayWrite({
          tx,
          cashDay,
          today,
          manager,
          lateEntryEnabled: isCashLateEntry(tenantCfg?.config),
          lateReason: body.lateReason,
          deskWhy,
        })
        const lateWhy = closedWrite.lateWhy
        const at = cashDay < today ? cashDayInstant(cashDay) : new Date()
        const dueDate = isDeferredMethod(body.method) ? (body.dueDate ?? null) : null
        // ماهِ دریافت همیشه، و اگر چک/نسیه سررسید دارد ماهِ سررسید هم — همان‌جا وارد تسویه می‌شود
        await assertPeriodsOpen(tx, at, at)
        const settlesAt = packageSettlementAt({ method: body.method, kind: "payment", createdAt: at, dueDate })
        if (settlesAt && settlesAt.getTime() !== at.getTime()) await assertPeriodsOpen(tx, settlesAt, settlesAt)

        // قفل ردیف دوره: دو قسطِ هم‌زمان نباید هر دو سقف را آزاد ببینند
        const [current] = await tx
          .select({
            id: patientPackages.id,
            paidAmount: patientPackages.paidAmount,
            price: patientPackages.priceAtSale,
            canceledAt: patientPackages.canceledAt,
            patientFileStatus: patients.fileStatus,
          })
          .from(patientPackages)
          .innerJoin(patients, eq(patients.id, patientPackages.patientId))
          .where(and(eq(patientPackages.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
          .for("update", { of: patientPackages })
        if (!current) throw new HttpError(404, "دوره پیدا نشد")
        assertPatientFileAllowsClinical({ fileStatus: current.patientFileStatus })
        if (current.canceledAt) throw new HttpError(400, "این دوره لغو شده و قسط تازه نمی‌گیرد")
        // سقف همان قاعدهٔ فروش است: دریافتیِ بیش از قیمت یعنی اشتباه تایپی
        if (current.paidAmount + body.amount > current.price)
          throw new HttpError(400, "با این قسط، دریافتی از قیمت دوره بیشتر می‌شود")

        const [created] = await tx
          .insert(packagePayments)
          .values({
            requestKey: retry?.key ?? null,
            requestHash: retry?.hash ?? null,
            tenantId: session.tid,
            patientPackageId: id,
            amount: body.amount,
            method: body.method,
            dueDate,
            note: body.note ?? null,
            createdBy: session.uid,
            createdAt: at,
          })
          .returning()
        const { dualWritePackagePaymentLedger } = await import("@/lib/cash-ledger-write")
        await dualWritePackagePaymentLedger(tx, {
          tenantId: session.tid,
          packagePaymentId: created.id,
          patientPackageId: id,
          businessDay: cashDay,
          kind: "payment",
          method: body.method,
          amount: body.amount,
          requestKey: retry?.key ?? null,
          requestHash: retry?.hash ?? null,
          dueDate,
          note: body.note ?? null,
          createdBy: session.uid,
          lateEntry: closedWrite.lateEntry,
          lateReason: closedWrite.lateEntry ? lateWhy : null,
        })
        // `paid_amount` جمعِ کش‌شده می‌ماند تا خواننده‌های موجود دست نخورند
        await tx
          .update(patientPackages)
          .set({ paidAmount: current.paidAmount + body.amount, updatedAt: new Date() })
          .where(eq(patientPackages.id, id))
        await logAudit(tx, session, {
          action: "create",
          entity: "package_payment",
          entityId: created.id,
          diff: {
            patientPackageId: id,
            ...body,
            paidAfter: current.paidAmount + body.amount,
            ...(cashDay < today || closedWrite.lateEntry
              ? {
                  cashDay,
                  lateReason: lateWhy,
                  lateEntry: closedWrite.lateEntry,
                  recordedAt: new Date().toISOString(),
                  recordedBy: session.uid,
                }
              : {}),
          },
        })
        return created
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management", "secretary", "sales"],
)
