// دفتر نقدی روز (طرح `8b`) — دریافت وجه و تخفیف مدیر روی یک نوبت.
//
// «باقی‌مانده» اینجا ذخیره نمی‌شود؛ `GET /visits` مشتقش می‌کند. این مسیر فقط
// ردیف اضافه می‌کند و هرگز ردیف قبلی را دست نمی‌زند — دفتر نقدی اصلاح‌شونده
// نیست، اصلاح یعنی ردیف تازه.
import { and, eq, isNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant, type Tx } from "@/db"
import type { SessionPayload } from "@/lib/session"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { paymentRequest, lockPaymentRequest, assertPaymentReplay } from "@/lib/payment-request"
import { paymentCreateSchema } from "@/lib/schemas"
import { ownerScope, ownerWriteScope } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"
import {
  assertDeskLateCashDay,
  cashDayInstant,
  lockCashDay,
  resolveClosedDayWrite,
} from "@/lib/cash-day"
import { isCashLateEntry } from "@/lib/cash-late-entry"
import { appointmentBusinessDay } from "@/lib/cash-ledger"
import { dualWritePaymentLedger } from "@/lib/cash-ledger-write"
import { tehranIsoDate } from "@/lib/date"
import {
  assertPatientFileAllowsClinical,
  assertPatientIdAllowsClinical,
} from "@/lib/patient-file-guard"
const payments = schema.payments
const appts = schema.appointments
const patients = schema.patients
const tenants = schema.tenants

/** پرداخت‌های یک نوبت — `?appointment=` اجباری است */
export const GET = withAuth(async (request, { session }) => {
  const appointment = new URL(request.url).searchParams.get("appointment")
  if (!appointment || !z.uuid().safeParse(appointment).success)
    return jsonError(400, "نوبت نامعتبر است")

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: payments.id,
        kind: payments.kind,
        method: payments.method,
        amount: payments.amount,
        smsReceipt: payments.smsReceipt,
        note: payments.note,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .innerJoin(appts, eq(appts.id, payments.appointmentId))
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .where(
        and(eq(payments.appointmentId, appointment), ownerScope(session, patients.originLineId)),
      )
      .orderBy(payments.createdAt),
  )
  return NextResponse.json(rows, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management", "secretary", "sales"])

/**
 * خدمتِ بی‌نوبت (ثبت از «ثبت خدمت») دفتر صندوق ندارد، چون `payments` به نوبت
 * بسته است. اولین ردیفِ صندوق برایش یک نوبتِ `done` در همان لحظهٔ خدمت
 * می‌سازد و رکورد را به آن وصل می‌کند؛ از آن به بعد همان ویزیتِ عادی است
 * (`visitTotals`، بدهیِ روزهای قبل، تسویهٔ صندوق). اگر قبلاً وصل شده، همان.
 */
async function attachWalkIn(tx: Tx, session: SessionPayload, recordId: string): Promise<string> {
  const records = schema.serviceRecords
  const [record] = await tx
    .select({
      id: records.id,
      appointmentId: records.appointmentId,
      patientId: records.patientId,
      serviceId: records.serviceId,
      providerId: records.providerId,
      performedAt: records.performedAt,
    })
    .from(records)
    .innerJoin(patients, eq(patients.id, records.patientId))
    // جلسهٔ دوره پولش هنگام فروش دوره گرفته شده — دفتر صندوق ندارد
    .where(
      and(
        eq(records.id, recordId),
        isNull(records.patientPackageId),
        ownerWriteScope(session, patients.originLineId),
      ),
    )
    .limit(1)
    .for("update", { of: records })
  if (!record) throw new HttpError(400, "خدمت پیدا نشد")
  if (record.appointmentId) return record.appointmentId
  const [appointment] = await tx
    .insert(appts)
    .values({
      tenantId: session.tid,
      patientId: record.patientId,
      serviceId: record.serviceId,
      providerId: record.providerId,
      startsAt: record.performedAt,
      // بازهٔ صفر را `PATCH /appointments` بعداً رد می‌کرد
      endsAt: new Date(record.performedAt.getTime() + 60_000),
      status: "done",
    })
    .returning({ id: appts.id })
  await tx
    .update(records)
    .set({ appointmentId: appointment.id, updatedAt: new Date() })
    .where(eq(records.id, record.id))
  await logAudit(tx, session, {
    action: "create",
    entity: "appointment",
    entityId: appointment.id,
    diff: { walkInServiceRecordId: record.id, status: "done" },
  })
  return appointment.id
}

/**
 * پرداختِ بدون نوبت (۲۰۲۶-۱۰-۱۰، فقط مدیر): یک نوبتِ `done`ِ بی‌خدمت در روزِ
 * صندوق می‌سازد که توضیحش همان توضیحِ پرداخت است. باقی‌ماندهٔ چنین ویزیتی
 * همیشه صفر است (`visitTotals` منفی را صفر می‌کند)، پس بدهی نمی‌سازد.
 */
async function attachCustom(
  tx: Tx,
  session: SessionPayload,
  patientId: string,
  at: Date,
  note: string | null,
): Promise<string> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.id, patientId), ownerWriteScope(session, patients.originLineId)))
    .limit(1)
  if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
  const [appointment] = await tx
    .insert(appts)
    .values({
      tenantId: session.tid,
      patientId,
      serviceId: null,
      note: note ?? "پرداخت بدون نوبت",
      startsAt: at,
      endsAt: new Date(at.getTime() + 60_000),
      status: "done",
    })
    .returning({ id: appts.id })
  await logAudit(tx, session, {
    action: "create",
    entity: "appointment",
    entityId: appointment.id,
    diff: { customPayment: true, status: "done" },
  })
  return appointment.id
}

export const POST = withAuth(async (request, { session }) => {
  const parsed = paymentCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  // LAZ-67: تخفیف (clinic type for desk) — secretary + human manager.
  // Refund still manager-only (cash leaves the till).
  if (body.kind === "discount") {
    const { canGrantDiscount } = await import("@/lib/discount-auth")
    if (!canGrantDiscount(session))
      return jsonError(403, "ثبت تخفیف فقط از دسترسی منشی یا مدیریت ممکن است")
  } else if (body.kind === "refund") {
    if (!isHumanManager(session))
      return jsonError(403, "ثبت استرداد فقط با حساب مدیر انجام می‌شود")
  }
  if (body.patientId && !isHumanManager(session))
    return jsonError(403, "پرداخت بدون نوبت فقط با حساب مدیر ثبت می‌شود")

  try {
    const retry = paymentRequest(request, body)
    const row = await withTenant(session.tid, async (tx) => {
      if (retry) {
        await lockPaymentRequest(tx, session.tid, "payment", retry.key)
        const [previous] = await tx.select().from(payments).where(eq(payments.requestKey, retry.key)).limit(1)
        if (previous) { assertPaymentReplay(previous, retry.hash, session.uid); return previous }
      }
      /**
       * ص1: gate/lock appointment Tehran business day for linked money (Owner).
       * Client cashDay only seeds walk-in/custom appointment startsAt.
       */
      const today = tehranIsoDate(new Date())
      const manager = isHumanManager(session)
      const requestedDay = body.cashDay ?? today

      // قبل از ساخت نوبتِ سفارشی — وگرنه پروندهٔ نیمه‌باز نوبتِ یتیم می‌ساخت
      if (body.patientId) await assertPatientIdAllowsClinical(tx, body.patientId)

      const appointmentId =
        body.appointmentId ??
        (body.patientId
          ? await attachCustom(tx, session, body.patientId, requestedDay < today ? cashDayInstant(requestedDay) : new Date(), body.note ?? null)
          : await attachWalkIn(tx, session, body.serviceRecordId!))
      // وجود نوبت **داخل** تراکنش چک می‌شود، وگرنه ردیف پرداختِ یتیم می‌ماند
      // قفل ردیف نوبت: بدون آن دو استردادِ هم‌زمان هر دو سقفِ یکسان را می‌خواندند
      // و مجموعشان از پولِ گرفته‌شده رد می‌شد (یافتهٔ بازبینی v1.30)
      const [appointment] = await tx
        .select({
          id: appts.id,
          prepaidAmount: appts.prepaidAmount,
          startsAt: appts.startsAt,
          patientFileStatus: patients.fileStatus,
        })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .where(and(eq(appts.id, appointmentId), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: appts })
      if (!appointment) throw new HttpError(400, "نوبت پیدا نشد")

      const businessDay = appointmentBusinessDay(appointment.startsAt)
      const deskWhy = assertDeskLateCashDay({
        cashDay: businessDay,
        today,
        manager,
        lateReason: body.lateReason,
      })
      await lockCashDay(tx, session.tid, businessDay, true)
      const [tenantCfg] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      const closedWrite = await resolveClosedDayWrite({
        tx,
        cashDay: businessDay,
        today,
        manager,
        lateEntryEnabled: isCashLateEntry(tenantCfg?.config),
        lateReason: body.lateReason,
        deskWhy,
      })
      const lateWhy = closedWrite.lateWhy

      // صندوق روی پروندهٔ نیمه‌باز قفل است (LAZ-36)
      assertPatientFileAllowsClinical({ fileStatus: appointment.patientFileStatus })
      // تخفیف و استردادِ صندوق از ۲۰۲۶-۰۹-۲۶ سهم کلینیک را در تسویه کم می‌کنند
      // (`deskReductions`)، پس روی نوبتِ دورهٔ بسته ممنوع‌اند. دریافتِ عادی آزاد
      // می‌ماند تا بدهیِ کهنه همیشه گرفتنی باشد.
      // دریافتِ عادی هم وقتی نوبت استرداد دارد ورودیِ تسویه است (اضافه‌دریافت
      // را عوض می‌کند و با آن ضررِ استرداد را)، پس آن حالت هم گارد می‌خورد
      const hasRefund =
        body.kind === "payment" &&
        (
          await tx
            .select({ id: payments.id })
            .from(payments)
            .where(and(eq(payments.appointmentId, appointmentId), eq(payments.kind, "refund")))
            .limit(1)
        ).length > 0
      if (body.kind !== "payment" || hasRefund)
        await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.appointmentId, appointmentId))

      // استرداد بیش از پولِ واقعاً گرفته‌شده یعنی اشتباه تایپی، نه استرداد (v1.30).
      // «گرفته‌شده» همان معادلهٔ `visitTotals` است: پیش‌پرداخت + پولِ روی رکوردها +
      // ردیف‌های پرداخت منهای استردادهای قبلی.
      if (body.kind === "refund") {
        const rows = await tx
          .select({ kind: payments.kind, amount: payments.amount })
          .from(payments)
          .where(eq(payments.appointmentId, appointmentId))
        // ردیفِ دوره‌ای بیرون می‌ماند — همان معادلهٔ `visitTotals` (پولش هنگام
        // خرید دوره گرفته شده و zod صفر نگهش می‌دارد، ولی این قید DB ندارد)
        const recs = await tx
          .select({ paidAmount: schema.serviceRecords.paidAmount })
          .from(schema.serviceRecords)
          .where(
            and(
              eq(schema.serviceRecords.appointmentId, appointmentId),
              isNull(schema.serviceRecords.patientPackageId),
            ),
          )
        const taken =
          (appointment.prepaidAmount ?? 0) +
          recs.reduce((s, r) => s + r.paidAmount, 0) +
          rows.filter((p) => p.kind === "payment").reduce((s, p) => s + p.amount, 0) -
          rows.filter((p) => p.kind === "refund").reduce((s, p) => s + p.amount, 0)
        if (body.amount > taken)
          throw new HttpError(400, "مبلغ استرداد از پول گرفته‌شدهٔ این نوبت بیشتر است")
      }

      // Owner 2026-12-05: payment_receipt retired — ignore smsReceipt; never queue.
      const [created] = await tx
        .insert(payments)
        .values({
          requestKey: retry?.key ?? null,
          requestHash: retry?.hash ?? null,
          tenantId: session.tid,
          appointmentId: appointmentId,
          kind: body.kind,
          method: body.method ?? null,
          amount: body.amount,
          smsReceipt: false,
          // چک و نسیه (۲۰۲۶-۰۸-۱۷) — `zod` و قیدِ `DB` هر دو می‌گویند این دو
          // با هم می‌آیند یا هیچ‌کدام
          dueDate: body.dueDate ?? null,
          reference: body.reference ?? null,
          note: body.note ?? null,
          createdBy: session.uid,
          ...(businessDay < today ? { createdAt: cashDayInstant(businessDay) } : {}),
        })
        .returning()
      await dualWritePaymentLedger(tx, {
        tenantId: session.tid,
        paymentId: created.id,
        appointmentId,
        appointmentStartsAt: appointment.startsAt,
        kind: body.kind,
        method: body.method ?? null,
        amount: body.amount,
        requestKey: retry?.key ?? null,
        requestHash: retry?.hash ?? null,
        dueDate: body.dueDate ?? null,
        reference: body.reference ?? null,
        note: body.note ?? null,
        createdBy: session.uid,
        businessDay,
        lateEntry: closedWrite.lateEntry,
        lateReason: closedWrite.lateEntry ? lateWhy : null,
      })
      await logAudit(tx, session, {
        action: "create",
        entity: "payment",
        entityId: created.id,
        diff:
          businessDay < today || closedWrite.lateEntry
            ? {
                ...created,
                cashDay: businessDay,
                lateReason: lateWhy,
                lateEntry: closedWrite.lateEntry,
                recordedAt: new Date().toISOString(),
                recordedBy: session.uid,
              }
            : created,
      })
      return created
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
    throw error
  }
}, ["management", "secretary"])
