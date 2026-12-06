import { and, asc, count, eq, gte, inArray, lt, ne, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import {
  OWN_LINE_CLIENT_LABEL,
  OWN_LINE_CLIENT_OWNERSHIP_ERROR,
  ownLineClientOwnershipAllowed,
} from "@/lib/line-visit"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { CROSS_LINE_ERROR, dayWindow, occupiesSlot } from "@/lib/appointment"
import {
  findExactAppointmentDuplicate,
  lockAppointments,
} from "@/lib/appointment-db"
import { HttpError, jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { CLINIC_LASER_LINE_CODE, pickClinicLaserProvider } from "@/lib/clinic-laser"
import { validateCustomValues } from "@/lib/custom-fields"
import { tehranIsoDate } from "@/lib/date"
import { OPEN_RECALL_STATES, canTransitionRecallState, weekWindow } from "@/lib/recall"
import { appointmentCreateSchema } from "@/lib/schemas"
import { canWriteLine, ownerScope, ownerWriteScope } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"
import { ensureBookingConfirmationQueued } from "@/lib/booking-confirmation-sms"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog
const providers = schema.providers
const defs = schema.customFieldDefs

const STATUSES = new Set(appts.status.enumValues)

// شماره تماس عمداً نیست — دفتر نوبت آن را نمایش نمی‌دهد و برگرداندنش
// یعنی استخراج انبوه PII با پیمایش روزها. لازم شد از `GET /patients/:id` گرفته شود.
const listColumns = {
  id: appts.id,
  patientId: appts.patientId,
  patientName: patients.name,
  patientCode: patients.code,
  serviceId: appts.serviceId,
  serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then ${OWN_LINE_CLIENT_LABEL} end, ${appts.note}, 'نوبت')`,
  ownLineClient: appts.ownLineClient,
  providerId: appts.providerId,
  providerName: providers.name,
  startsAt: appts.startsAt,
  endsAt: appts.endsAt,
  status: appts.status,
  // علت لغو/غیبت (v1.32) — بدون آن، دلیلِ جمع‌شده در هیچ فهرستی دیده نمی‌شد
  cancelReason: appts.cancelReason,
  prepaidAmount: appts.prepaidAmount,
  extraServiceIds: appts.extraServiceIds,
  remindSms: appts.remindSms,
  remindWhatsapp: appts.remindWhatsapp,
  custom: appts.custom,
}

/** `?day=YYYY-MM-DD` یا `?week=YYYY-MM-DD` — پیش‌فرض امروز؛ مرزها نیمه‌شب تهران */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { pageSize, offset } = parsePaging(params)

  // پیش‌فرض «امروزِ تهران» است نه امروزِ محلی سرور — سرور UTC تا ۳:۳۰ بامداد روز قبل را می‌داد
  const weekParam = params.get("week")
  const window = weekParam
    ? weekWindow(weekParam)
    : dayWindow(params.get("day") ?? tehranIsoDate(new Date()))
  if (!window) return jsonError(400, "بازه نامعتبر است (YYYY-MM-DD)")

  const status = params.get("status")
  if (status && !STATUSES.has(status as (typeof appts.status.enumValues)[number])) {
    return jsonError(400, "وضعیت نامعتبر است")
  }
  const provider = params.get("provider")
  if (provider && !z.uuid().safeParse(provider).success) return jsonError(400, "ارائه‌دهنده نامعتبر است")

  // دید نقش «لاین» مثل پیگیری‌ها: مبنا مالکیت بیمار (origin_line)
  const where = and(
    gte(appts.startsAt, window.from),
    lt(appts.startsAt, window.to),
    ownerScope(session, patients.originLineId),
    status ? eq(appts.status, status as (typeof appts.status.enumValues)[number]) : undefined,
    provider ? eq(appts.providerId, provider) : undefined,
  )

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select(listColumns)
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .leftJoin(providers, eq(providers.id, appts.providerId))
      .where(where)
      .orderBy(asc(appts.startsAt), appts.id)
      .limit(pageSize)
      .offset(offset)
    // شمارش باید همان joinهای فهرست را داشته باشد وگرنه total با ردیف‌ها نمی‌خواند
    const [totals] = await tx
      .select({ n: count() })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .where(where)
    // خدمت‌های همراه در همان `serviceName` می‌آیند («ولکینو + کویتیشن») تا هر
    // فهرستی که نام خدمت را نشان می‌دهد بی‌تغییر هر دو را ببیند
    const extraIds = [...new Set(rows.flatMap((r) => r.extraServiceIds))]
    const extraNames = extraIds.length
      ? new Map(
          (await tx.select({ id: services.id, name: services.name }).from(services).where(inArray(services.id, extraIds))).map(
            (s) => [s.id, s.name],
          ),
        )
      : new Map<string, string>()
    const named = rows.map((r) => ({
      ...r,
      serviceName: [r.serviceName, ...r.extraServiceIds.map((id) => extraNames.get(id)).filter(Boolean)].join(" + "),
    }))
    return { rows: named, total: totals?.n ?? 0, from: window.from.toISOString(), to: window.to.toISOString() }
  })
  return NextResponse.json(result)
},
// فهرست صریح تا نقش ناشناختهٔ آینده خودکار مجوز نگیرد. `sales` هست چون قرارداد #9:
// «نقش فروش همه چیز را می‌بیند» و پیگیریِ نوبت کار خودش است.
["management", "secretary", "line", "sales"])

export const POST = withAuth(async (request, { session }) => {
  const parsed = appointmentCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  const status = body.status ?? "booked"
  // نوبتِ «تمام‌شده» بدون خدمتِ ثبت‌شده معنا ندارد (فاز ۳، همان گاردِ `PATCH`)
  if (status === "done") return jsonError(400, "نوبت تمام‌شده مستقیم ساخته نمی‌شود — اول خدمت را ثبت کنید")
  const start = new Date(body.startsAt)
  const end = new Date(body.endsAt)

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // FK از RLS عبور می‌کند — وجود هر مرجع صریح داخل تنانت چک می‌شود.
      // بیمار با lineScope خوانده می‌شود: نقش «لاین» برای بیمار لاین دیگر نوبت نمی‌گذارد.
      const [patient] = await tx
        .select({
          id: patients.id,
          originLineId: patients.originLineId,
          name: patients.name,
          phone: patients.phone,
        })
        .from(patients)
        .where(and(eq(patients.id, body.patientId), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
      if (!patient) throw new HttpError(400, "بیمار پیدا نشد")

      // پزشک + زمان + توضیح (تصمیم مالک ۲۰۲۶-۱۰-۱۰): نوبت خدمت نمی‌گیرد و خدمت داخل
      // اتاق ثبت می‌شود. «مراجع خود لاین» (v2.06) صریحاً بدون خدمت می‌ماند؛ خدمتِ
      // صفرریالیِ v1.82 دیگر خودکار ساخته نمی‌شود (کاتالوگش برای تاریخچه می‌ماند).
      // لیزر کلینیک (LAZ-68): نوبت روی لاین L همیشه با «واحد لیزر» (auto-select)
      let providerId = body.providerId
      const [pvRequested] = await tx
        .select({ id: providers.id, lineId: providers.lineId, name: providers.name })
        .from(providers)
        .where(eq(providers.id, providerId))
        .limit(1)
      if (!pvRequested) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
      if (pvRequested.lineId) {
        const [pline] = await tx
          .select({ code: schema.serviceLines.code })
          .from(schema.serviceLines)
          .where(eq(schema.serviceLines.id, pvRequested.lineId))
          .limit(1)
        if (pline?.code === CLINIC_LASER_LINE_CODE) {
          const onLine = await tx
            .select({ id: providers.id, name: providers.name, lineId: providers.lineId })
            .from(providers)
            .where(eq(providers.lineId, pvRequested.lineId))
          const unit = pickClinicLaserProvider(onLine, pvRequested.lineId)
          if (!unit) throw new HttpError(409, "واحد لیزر کلینیک روی لاین لیزر تعریف نشده است")
          providerId = unit.id
        }
      }
      const [pv] = await tx
        .select({ lineId: providers.lineId })
        .from(providers)
        .where(eq(providers.id, providerId))
        .limit(1)
      if (!pv) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
      // گاردِ لاین: نقشِ لاین فقط با ارائه‌دهندهٔ لاینِ خودش نوبت می‌گذارد.
      if (session.role === "line" && pv.lineId === null) throw new HttpError(403, CROSS_LINE_ERROR)
      if (pv.lineId !== null && !canWriteLine(session, pv.lineId)) throw new HttpError(403, CROSS_LINE_ERROR)
      const ownLineClient = Boolean(body.ownLineClient)
      if (!ownLineClientOwnershipAllowed(ownLineClient, patient.originLineId, pv.lineId ?? null)) {
        throw new HttpError(400, OWN_LINE_CLIENT_OWNERSHIP_ERROR)
      }
      const serviceId = null

      const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "appointment"))
      const custom = validateCustomValues(fieldDefs, body.custom ?? {})
      if (!custom.ok) throw new HttpError(400, Object.values(custom.errors)[0] ?? "فیلدهای سفارشی نامعتبرند")

      if (occupiesSlot(status)) {
        // قفل قبل از چک — وگرنه دو درخواست هم‌زمان هر دو جا را خالی می‌بینند
        await lockAppointments(tx, session.tid)
        const duplicate = await findExactAppointmentDuplicate(tx, {
          patientId: body.patientId,
          serviceId,
          providerId,
          start,
          end,
        })
        if (duplicate) {
          throw new HttpError(409, "برای این بیمار و خدمت در همین زمان نوبت ثبت شده است")
        }
        // تداخل ارائه‌دهنده عمداً چک نمی‌شود (v1.81): چند نوبت در یک ساعت مجاز است
      }

      const [inserted] = await tx
        .insert(appts)
        .values({
          tenantId: session.tid,
          patientId: body.patientId,
          serviceId,
          note: body.note ?? null,
          ownLineClient,
          providerId,
          startsAt: start,
          endsAt: end,
          status,
          prepaidAmount: ownLineClient ? 0 : (body.prepaidAmount ?? 0),
          remindSms: body.remindSms ?? true,
          custom: custom.data,
        })
        .returning()

      // یادآوری مبدأ در همان تراکنش بسته می‌شود — دو فراخوان جدا یعنی نیمه‌کاره ماندن
      let resolvedRecall: string | null = null
      if (body.recallId) {
        const [recall] = await tx
          .select({
            id: schema.recalls.id,
            state: schema.recalls.state,
            assigneeId: schema.recalls.assigneeId,
          })
          .from(schema.recalls)
          .innerJoin(patients, eq(patients.id, schema.recalls.patientId))
          // بدون قید بیمار، هر کاربری می‌توانست با یک نوبت دلخواه، یادآوریِ بیمار دیگری را
          // به وضعیت پایانی `booked` ببرد و پیگیری بالینی‌اش را برای همیشه ببندد
          .where(
            and(
              eq(schema.recalls.id, body.recallId),
              eq(schema.recalls.patientId, body.patientId),
              ownerWriteScope(session, patients.originLineId),
            ),
          )
          .limit(1)
          .for("update", { of: schema.recalls })
        if (!recall) throw new HttpError(400, "یادآوری پیدا نشد")
        if (!canTransitionRecallState(recall.state, "booked"))
          throw new HttpError(400, `گذار از «${recall.state}» به «booked» مجاز نیست`)
        await tx
          .update(schema.recalls)
          .set({
            state: "booked",
            resolution: "نوبت ثبت شد",
            resolvedBy: session.uid,
            updatedAt: new Date(),
          })
          .where(eq(schema.recalls.id, body.recallId))
        const [recallEvent] = await tx
          .insert(schema.recallEvents)
          .values({
            tenantId: session.tid,
            recallId: body.recallId,
            kind: "result",
            outcome: "booked",
            note: "نوبت ثبت شد",
            assigneeId: recall.assigneeId,
            createdBy: session.uid,
          })
          .returning({ id: schema.recallEvents.id })
        await logAudit(tx, session, {
          action: "create",
          entity: "recall_event",
          entityId: recallEvent.id,
          diff: { recallId: body.recallId, kind: "result", outcome: "booked", appointmentId: inserted.id },
        })
        await logAudit(tx, session, {
          action: "update",
          entity: "recall",
          entityId: body.recallId,
          diff: { state: { from: recall.state, to: "booked" }, resolution: "نوبت ثبت شد", appointmentId: inserted.id },
        })
        resolvedRecall = body.recallId
      }

      /**
       * پیگیریِ «نوبت ازدست‌رفته» (`rebook`) با **هر** نوبتِ تازهٔ همان بیمار
       * بسته می‌شود، نه فقط وقتی نوبت از لینکِ خودِ پیگیری آمده (فاز ۳). پیش از
       * این، پذیرشی که مراجع را از صفحهٔ عادی نوبت‌دهی رزرو می‌کرد پیگیری را باز
       * می‌گذاشت و منشی بعداً به بیماری زنگ می‌زد که نوبتش را گرفته بود.
       * ترمیم و تزریق دوم عمداً خودکار بسته نمی‌شوند: پیگیریِ بالینی‌اند و هر
       * نوبتی جوابشان نیست.
       */
      const autoClosed: string[] = []
      if (occupiesSlot(status)) {
        const openRebooks = await tx
          .select({ id: schema.recalls.id, state: schema.recalls.state, assigneeId: schema.recalls.assigneeId })
          .from(schema.recalls)
          .where(
            and(
              eq(schema.recalls.patientId, body.patientId),
              eq(schema.recalls.kind, "rebook"),
              inArray(schema.recalls.state, [...OPEN_RECALL_STATES]),
              resolvedRecall ? ne(schema.recalls.id, resolvedRecall) : undefined,
            ),
          )
          .for("update")
        for (const r of openRebooks) {
          await tx
            .update(schema.recalls)
            .set({ state: "booked", resolution: "نوبت ثبت شد", resolvedBy: session.uid, updatedAt: new Date() })
            .where(eq(schema.recalls.id, r.id))
          const [event] = await tx
            .insert(schema.recallEvents)
            .values({
              tenantId: session.tid,
              recallId: r.id,
              kind: "result",
              outcome: "booked",
              note: "نوبت ثبت شد",
              assigneeId: r.assigneeId,
              createdBy: session.uid,
            })
            .returning({ id: schema.recallEvents.id })
          await logAudit(tx, session, {
            action: "create",
            entity: "recall_event",
            entityId: event.id,
            diff: { recallId: r.id, kind: "result", outcome: "booked", appointmentId: inserted.id },
          })
          await logAudit(tx, session, {
            action: "update",
            entity: "recall",
            entityId: r.id,
            diff: { state: { from: r.state, to: "booked" }, resolution: "نوبت ثبت شد", appointmentId: inserted.id },
          })
          autoClosed.push(r.id)
        }
      }

      await logAudit(tx, session, {
        action: "create",
        entity: "appointment",
        entityId: inserted.id,
        diff: { ...body, status, custom: custom.data, resolvedRecall, autoClosedRecalls: autoClosed },
      })

      const [tenantCfg] = await tx
        .select({ config: schema.tenants.config })
        .from(schema.tenants)
        .limit(1)

      // Savepoint: SMS enqueue must never abort appointment create (missing enum, etc.).
      try {
        await tx.transaction(async (sp) => {
          await ensureBookingConfirmationQueued(sp, session, {
            appointmentId: inserted.id,
            patientName: patient.name,
            patientPhone: patient.phone,
            startsAt: inserted.startsAt,
            remindSms: inserted.remindSms,
          })
        })
      } catch (error) {
        // Drizzle wraps PG as `Failed query … params: …` — never log that (PII in params).
        const cause =
          typeof error === "object" && error !== null && "cause" in error
            ? (error as { cause?: unknown }).cause
            : undefined
        const pg =
          typeof cause === "object" && cause !== null
            ? (cause as { code?: unknown; message?: unknown })
            : null
        console.error("booking_confirmation enqueue failed", {
          appointmentId: inserted.id,
          code: typeof pg?.code === "string" ? pg.code : undefined,
          message: typeof pg?.message === "string" ? pg.message : "enqueue_failed",
        })
      }

      if ((inserted.prepaidAmount ?? 0) > 0) {
        const { isWalletEnabled } = await import("@/lib/patient-wallet")
        if (isWalletEnabled(tenantCfg?.config)) {
          const { ensureWalletDepositHold } = await import("@/lib/patient-wallet-deposit")
          const hold = await ensureWalletDepositHold(tx, {
            session,
            patientId: inserted.patientId,
            appointmentId: inserted.id,
            appointmentStartsAt: inserted.startsAt,
            amount: inserted.prepaidAmount ?? 0,
            method: body.depositMethod ?? "",
            custom: (inserted.custom as Record<string, unknown> | null) ?? custom.data,
            status: inserted.status,
            walletEnabled: true,
            actorIsManager: isHumanManager(session),
          })
          await tx
            .update(appts)
            .set({
              custom: hold.custom,
              prepaidAmount: hold.prepaidAmount,
              updatedAt: new Date(),
            })
            .where(eq(appts.id, inserted.id))
          inserted.custom = hold.custom
          inserted.prepaidAmount = hold.prepaidAmount
        } else {
          // ص2: payment-rail deposit hold (till counts payments; prepaid mirrors remaining)
          const { ensureDepositHold } = await import("@/lib/cash-deposit-write")
          const hold = await ensureDepositHold(tx, {
            session,
            appointmentId: inserted.id,
            appointmentStartsAt: inserted.startsAt,
            amount: inserted.prepaidAmount,
            method: body.depositMethod ?? "",
            custom: (inserted.custom as Record<string, unknown> | null) ?? custom.data,
            lateReason: body.depositLateReason ?? null,
            status: inserted.status,
          })
          if (hold.custom !== inserted.custom) {
            await tx
              .update(appts)
              .set({ custom: hold.custom, updatedAt: new Date() })
              .where(eq(appts.id, inserted.id))
            inserted.custom = hold.custom
          }
          const { bridgePrepaidLedger } = await import("@/lib/cash-ledger-write")
          await bridgePrepaidLedger(tx, {
            tenantId: session.tid,
            appointmentId: inserted.id,
            appointmentStartsAt: inserted.startsAt,
            prepaidAmount: inserted.prepaidAmount,
            status: inserted.status,
            createdBy: session.uid,
          })
        }
      }

      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
},
// `sales` هم می‌نویسد: دکمهٔ «ثبت نوبت» در صفحهٔ پیگیری کار اوست
// (قرارداد §4: نوتیف به فروش/مدیریت، تصمیم دستی) — بدون این، بن‌بست 403 می‌خورد.
["management", "secretary", "line", "sales"])
