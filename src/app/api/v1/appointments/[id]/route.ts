import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import {
  canTransitionAppointment,
  CROSS_LINE_ERROR,
  dayWindow,
  isTerminalAppointmentStatus,
  MAX_APPOINTMENT_MS,
  occupiesSlot,
  triggersRebookRecall,
} from "@/lib/appointment"
import { CLINIC_LASER_LINE_CODE, pickClinicLaserProvider } from "@/lib/clinic-laser"
import {
  findExactAppointmentDuplicate,
  lockAppointments,
} from "@/lib/appointment-db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"
import { cashDayInstant, lockCashDay } from "@/lib/cash-day"
import { isHumanManager } from "@/lib/session"
import { diffOf, logAudit } from "@/lib/audit"
import { mergeCustomValues } from "@/lib/custom-fields"
import { tehranIsoDate } from "@/lib/date"
import {
  LINE_VISIT_SERVICE_NAME,
  OWN_LINE_CLIENT_OWNERSHIP_ERROR,
  ownLineClientOwnershipAllowed,
} from "@/lib/line-visit"
import { assertPatientFileAllowsClinical } from "@/lib/patient-file-guard"
import { isUniqueViolation, pgCode } from "@/lib/patient-code"
import { OPEN_RECALL_STATES, recallSuppressed } from "@/lib/recall"
import { appointmentPatchSchema } from "@/lib/schemas"
import { canWriteLine, ownerWriteScope } from "@/lib/scope"
import {
  enqueueAppointmentCancelledSms,
  enqueueAppointmentRescheduledSms,
  suppressQueuedAppointmentReminder,
} from "@/lib/sms-appointment-lifecycle"
import { queueVisitSurvey } from "@/lib/visit-review"

const appts = schema.appointments
const patients = schema.patients

/** ویرایش نوبت: جابه‌جایی زمان، تغییر اتاق/ارائه‌دهنده، تغییر وضعیت */
export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = appointmentPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // قفل مجموعه قبل از خواندن ردیف — چک تداخل و نوشتن باید اتمیک بمانند
      await lockAppointments(tx, session.tid)
      const [current] = await tx
        .select({
          id: appts.id,
          patientId: appts.patientId,
          serviceId: appts.serviceId,
          note: appts.note,
          ownLineClient: appts.ownLineClient,
          providerId: appts.providerId,
          startsAt: appts.startsAt,
          endsAt: appts.endsAt,
          status: appts.status,
          cancelReason: appts.cancelReason,
          visitStartedAt: appts.visitStartedAt,
          visitEndedAt: appts.visitEndedAt,
          prepaidAmount: appts.prepaidAmount,
          remindSms: appts.remindSms,
          remindWhatsapp: appts.remindWhatsapp,
          custom: appts.custom,
          patientName: patients.name,
          patientPhone: patients.phone,
          patientFileStatus: patients.fileStatus,
          // برای گاردِ پیگیریِ `rebook` (۲۰۲۶-۰۹-۳۰)
          originLineId: patients.originLineId,
          // نوبتِ بی‌خدمت (۲۰۲۶-۱۰-۱۰): لاین از ارائه‌دهنده می‌آید
          serviceLineId: schema.serviceLines.id,
          lineRecallsEnabled: schema.serviceLines.recallsEnabled,
          lineOwnsClients: schema.serviceLines.ownsClients,
        })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .leftJoin(schema.serviceCatalog, eq(schema.serviceCatalog.id, appts.serviceId))
        .leftJoin(schema.providers, eq(schema.providers.id, appts.providerId))
        .leftJoin(
          schema.serviceLines,
          eq(schema.serviceLines.id, sql`coalesce(${schema.serviceCatalog.lineId}, ${schema.providers.lineId})`),
        )
        .where(and(eq(appts.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: appts })
      if (!current) throw new HttpError(404, "نوبت پیدا نشد")

      const status = body.status ?? current.status
      // زمان ویزیت را **سرور** می‌زند، نه کلاینت: «فرستادم داخل» و «پایان ویزیت»
      // دو دکمه‌اند و ساعتشان باید ساعت واقعی سرور باشد. هر کدام یک‌بار ثبت
      // می‌شود؛ گذار تکراری زمان قبلی را خراب نمی‌کند.
      const now = new Date()
      const next = {
        providerId: body.providerId !== undefined ? body.providerId : current.providerId,
        startsAt: body.startsAt ? new Date(body.startsAt) : current.startsAt,
        endsAt: body.endsAt ? new Date(body.endsAt) : current.endsAt,
        status,
        visitStartedAt:
          status === "in_visit" && !current.visitStartedAt ? now : current.visitStartedAt,
        visitEndedAt:
          status === "done" && current.visitStartedAt && !current.visitEndedAt
            ? now
            : current.visitEndedAt,
        // دلیل روی لغو/غیبت/منقضی معنا دارد؛ برگشت به وضعیت زنده پاکش می‌کند
        cancelReason:
          body.cancelReason !== undefined
            ? body.cancelReason
            : ["canceled", "no_show", "expired"].includes(status)
              ? current.cancelReason
              : null,
        ownLineClient:
          body.ownLineClient !== undefined ? body.ownLineClient : current.ownLineClient,
        prepaidAmount: body.prepaidAmount ?? current.prepaidAmount,
        remindSms: body.remindSms ?? current.remindSms,
        remindWhatsapp: body.remindWhatsapp ?? current.remindWhatsapp,
        note: body.note !== undefined ? body.note : current.note,
      }
      // T-19: مراجع خود لاین پیش‌پرداخت ندارد
      if (next.ownLineClient) next.prepaidAmount = 0
      if (!canTransitionAppointment(current.status, next.status))
        throw new HttpError(400, `گذار از «${current.status}» به «${next.status}» مجاز نیست`)

      // قفل سخت پروندهٔ نیمه‌باز: چک‌این، شروع ویزیت، پیش‌پرداخت (LAZ-36)
      const checkingIn =
        (next.status === "arrived" || next.status === "in_visit") &&
        current.status !== next.status
      const prepaidChanged = next.prepaidAmount !== current.prepaidAmount
      if (checkingIn || prepaidChanged) {
        assertPatientFileAllowsClinical({ fileStatus: current.patientFileStatus })
      }

      // پیش‌پرداخت با وجودِ استرداد ورودیِ تسویه است (`deskReductions`: استرداد
      // فقط بیش از اضافه‌دریافت ضرر است)، پس روی دورهٔ بسته عوض نمی‌شود
      if (next.prepaidAmount !== current.prepaidAmount) {
        const [refund] = await tx
          .select({ id: schema.payments.id })
          .from(schema.payments)
          .where(and(eq(schema.payments.appointmentId, id), eq(schema.payments.kind, "refund")))
          .limit(1)
        if (refund) await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.appointmentId, id))
      }

      // بازه ترکیبی (یک سرِ جدید روی یک سرِ قدیم) هم باید معتبر بماند
      const span = next.endsAt.getTime() - next.startsAt.getTime()
      if (span <= 0) throw new HttpError(400, "زمان پایان باید بعد از شروع باشد")
      if (span > MAX_APPOINTMENT_MS) throw new HttpError(400, "طول نوبت نمی‌تواند بیش از ۱۲ ساعت باشد")

      // جابه‌جاییِ نوبتِ مرده ممنوع (v1.32، یافتهٔ بازبینی): گذارِ «همان به همان»
      // مجاز است و `occupiesSlot(canceled)` هم نادرست، پس بدونِ این گارد تغییرِ
      // زمانِ ردیفِ لغوشده از چکِ تداخل رد می‌شد و «موفق» برمی‌گشت — مثلاً وقتی
      // کاربری وسطِ جابه‌جاییِ کاربرِ دیگر نوبت را لغو کرده. احیای هم‌زمان
      // (وضعیتِ زنده در همان بدنه) عمداً مجاز می‌ماند و چک تداخل را هم می‌خورد.
      // `expired` هم پایانی است (LAZ-68) — جابه‌جایی ندارد.
      if (
        (body.startsAt || body.endsAt) &&
        isTerminalAppointmentStatus(current.status) &&
        current.status !== "done" &&
        !occupiesSlot(next.status)
      )
        throw new HttpError(409, "این نوبت لغو، غیبت یا منقضی شده و جابه‌جا نمی‌شود — نوبت تازه ثبت کنید")

      /**
       * روی `next.providerId` نه `body.providerId`: گاردِ `POST` بدونِ این
       * دور می‌خورد. نقشِ `line` نوبتی بدونِ ارائه‌دهنده می‌ساخت (که از گاردِ
       * `POST` رد می‌شود) و بعد با یک `PATCH` ارائه‌دهندهٔ لاینِ دیگر را
       * می‌نشاند — تقویمِ آن لاین اشغال می‌شد و `findClash` هر کسِ دیگری را
       * `409` می‌داد. با اجرا دیده شد، نه با خواندنِ کد.
       *
       * چکِ **هر بار** است نه فقط وقتی `providerId` در بدنه آمده: جابه‌جاکردنِ
       * ساعتِ نوبتی که از قبل ارائه‌دهندهٔ لاینِ دیگر دارد هم همان اشغال است.
       */
      if (next.providerId) {
        const [provider] = await tx
          .select({ id: schema.providers.id, lineId: schema.providers.lineId })
          .from(schema.providers)
          .where(eq(schema.providers.id, next.providerId))
          .limit(1)
        if (!provider) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
        // لیزر کلینیک: هر ارائه‌دهنده روی لاین L → واحد لیزر
        if (provider.lineId) {
          const [pline] = await tx
            .select({ code: schema.serviceLines.code })
            .from(schema.serviceLines)
            .where(eq(schema.serviceLines.id, provider.lineId))
            .limit(1)
          if (pline?.code === CLINIC_LASER_LINE_CODE) {
            const onLine = await tx
              .select({
                id: schema.providers.id,
                name: schema.providers.name,
                lineId: schema.providers.lineId,
              })
              .from(schema.providers)
              .where(eq(schema.providers.lineId, provider.lineId))
            const unit = pickClinicLaserProvider(onLine, provider.lineId)
            if (!unit) throw new HttpError(409, "واحد لیزر کلینیک روی لاین لیزر تعریف نشده است")
            next.providerId = unit.id
          }
        }
        // ارائه‌دهندهٔ بدون لاین مالِ هیچ لاینی نیست — همان استثنای `POST`
        if (provider.lineId !== null && !canWriteLine(session, provider.lineId)) {
          throw new HttpError(403, CROSS_LINE_ERROR)
        }
        // T-19 / owner: پرچم یا تعویض ارائه‌دهنده نباید مالکیت را دور بزند
        if (
          !ownLineClientOwnershipAllowed(
            next.ownLineClient,
            current.originLineId,
            provider.lineId ?? null,
          )
        ) {
          throw new HttpError(400, OWN_LINE_CLIENT_OWNERSHIP_ERROR)
        }
      } else if (next.ownLineClient) {
        // بدون ارائه‌دهنده مالکیت هم‌لاین معنا ندارد
        throw new HttpError(400, OWN_LINE_CLIENT_OWNERSHIP_ERROR)
      }

      let custom = current.custom as Record<string, unknown>
      if (body.custom) {
        const defs = await tx
          .select()
          .from(schema.customFieldDefs)
          .where(eq(schema.customFieldDefs.entity, "appointment"))
        const merged = mergeCustomValues(custom, defs, body.custom)
        if (!merged.ok) throw new HttpError(400, Object.values(merged.errors)[0] ?? "فیلدهای سفارشی نامعتبرند")
        custom = merged.data
      }

      // ص2 deposit lifecycle — or T-21 wallet path when walletEnabledAt ON
      {
        const {
          ensureDepositHold,
          refundDepositOnCancel,
          markDepositPendingNoShow,
          guardPrepaidChangeForDeposit,
          readDepositCustom,
        } = await import("@/lib/cash-deposit-write")
        const { assertMayClearDeposit } = await import("@/lib/cash-deposit")
        const { isWalletEnabled } = await import("@/lib/patient-wallet")
        const [tenantCfg] = await tx
          .select({ config: schema.tenants.config })
          .from(schema.tenants)
          .limit(1)
        const walletOn = isWalletEnabled(tenantCfg?.config)
        const goingCanceled = next.status === "canceled" && current.status !== "canceled"
        const goingNoShow = next.status === "no_show" && current.status !== "no_show"
        const depositPrepaidChanged = next.prepaidAmount !== current.prepaidAmount
        const depositState = readDepositCustom(custom)
        const openWalletHold =
          walletOn &&
          (depositState.phase === "held" || depositState.phase === "pending_no_show") &&
          depositState.amount > 0
        // Under wallet prepaid mirror is 0 — clearing via prepaidAmount:0 is still a
        // real attempt to drop an open hold and must not silent-noop.
        const clearingOpenHold =
          body.prepaidAmount === 0 &&
          !goingCanceled &&
          ((current.prepaidAmount ?? 0) > 0 || openWalletHold)

        if (clearingOpenHold) {
          assertMayClearDeposit({
            previous: depositState,
            actorIsManager: isHumanManager(session),
          })
          throw new HttpError(
            409,
            "برای عودت بیعانه نوبت را لغو کنید؛ برای غیبت از تصمیم مدیر استفاده کنید",
          )
        }

        if (depositPrepaidChanged || (walletOn && (next.prepaidAmount ?? 0) > 0 && openWalletHold)) {
          guardPrepaidChangeForDeposit({
            custom,
            nextPrepaid: next.prepaidAmount ?? 0,
            prevPrepaid: current.prepaidAmount ?? 0,
            actorIsManager: isHumanManager(session),
            depositMethod: body.depositMethod,
          })
          if ((next.prepaidAmount ?? 0) > 0) {
            if (walletOn) {
              const { ensureWalletDepositHold } = await import("@/lib/patient-wallet-deposit")
              const hold = await ensureWalletDepositHold(tx, {
                session,
                patientId: current.patientId,
                appointmentId: id,
                appointmentStartsAt: next.startsAt,
                amount: next.prepaidAmount ?? 0,
                method: body.depositMethod ?? depositState.method ?? "",
                custom,
                status: next.status,
                walletEnabled: true,
                actorIsManager: isHumanManager(session),
              })
              custom = hold.custom
              next.prepaidAmount = hold.prepaidAmount
            } else if (depositPrepaidChanged) {
              const hold = await ensureDepositHold(tx, {
                session,
                appointmentId: id,
                appointmentStartsAt: next.startsAt,
                amount: next.prepaidAmount,
                method: body.depositMethod ?? depositState.method ?? "",
                custom,
                lateReason: body.depositLateReason ?? body.cancelReason ?? null,
                status: next.status,
              })
              custom = hold.custom
            }
          }
        }

        if (goingCanceled) {
          const { sumEarmarkedTopupForAppointment } = await import("@/lib/patient-wallet")
          const { shouldUseWalletDepositCancel } = await import("@/lib/patient-wallet-cutover")
          const earmarked = await sumEarmarkedTopupForAppointment(tx, id)
          const useWalletCancel = shouldUseWalletDepositCancel({
            walletEnabled: walletOn,
            custom,
            earmarked,
          })
          if (useWalletCancel) {
            // Flag OFF but already migrated: never cash-refund (would double-pay).
            const { walletDepositOnCancel } = await import("@/lib/patient-wallet-deposit")
            const cleared = await walletDepositOnCancel(tx, {
              appointmentId: id,
              custom,
              walletEnabled: true,
            })
            next.prepaidAmount = cleared.prepaidAmount
            custom = cleared.custom
          } else {
            const refunded = await refundDepositOnCancel(tx, {
              session,
              appointmentId: id,
              appointmentStartsAt: next.startsAt,
              custom,
              prepaidAmount: next.prepaidAmount ?? current.prepaidAmount ?? 0,
              depositMethod: body.depositMethod ?? readDepositCustom(custom).method,
            })
            next.prepaidAmount = refunded.prepaidAmount
            custom = refunded.custom
          }
        } else if (goingNoShow) {
          const { sumEarmarkedTopupForAppointment } = await import("@/lib/patient-wallet")
          const { shouldUseWalletDepositCancel } = await import("@/lib/patient-wallet-cutover")
          const earmarked = await sumEarmarkedTopupForAppointment(tx, id)
          const useWalletPending = shouldUseWalletDepositCancel({
            walletEnabled: walletOn,
            custom,
            earmarked,
          })
          if (useWalletPending) {
            const { markWalletDepositPendingNoShow } = await import(
              "@/lib/patient-wallet-deposit"
            )
            custom = markWalletDepositPendingNoShow(
              custom,
              earmarked || (next.prepaidAmount ?? 0) || readDepositCustom(custom).amount,
            )
          } else {
            custom = await markDepositPendingNoShow(tx, {
              custom,
              prepaidAmount: next.prepaidAmount ?? 0,
              appointmentId: id,
            })
          }
        }
      }

      // ویزیتِ بی‌ارائه‌دهنده گیر می‌کرد (فاز ۳): در کارت هیچ ارائه‌دهنده‌ای
      // نمی‌نشست، پنل ویزیت خدمتش را ثبت نمی‌کرد و بدون خدمت هم بسته نمی‌شد.
      // پس «فرستادن داخل» ارائه‌دهنده می‌خواهد؛ `/flow` همان‌جا انتخابش می‌کند.
      if (
        next.status === "in_visit" &&
        !next.providerId &&
        (current.status !== "in_visit" || body.providerId !== undefined)
      )
        throw new HttpError(409, "اول ارائه‌دهندهٔ این نوبت را انتخاب کنید")

      // یک ارائه‌دهنده در آنِ واحد فقط **یک** نفر را داخل دارد (نوبت‌ها می‌توانند
      // هم‌ساعت باشند، ویزیت نه). قفل `lockAppointments` بالاتر گرفته شده، پس این خواندن اتمیک است.
      // پنجره از روزِ تهرانِ **الان** است نه `startsAt` (که از بدنه می‌آید و
      // با فرستادنِ نوبتِ فردا یا جابه‌جاییِ بعدی دور زده می‌شد): ویزیتِ
      // بازماندهٔ روزهای قبل (کسی «پایان» نزده) نباید پذیرشِ امروز را قفل کند؛
      // آن‌ها در `/flow` جدا نشان داده می‌شوند. ویزیتِ باز از امروز به بعد (حتی
      // نوبتِ فردا که زودتر داخل رفته) یعنی الان کسی داخل است. جابه‌جاییِ زمان
      // یا ارائه‌دهندهٔ ویزیتِ باز هم دوباره چک می‌شود.
      if (
        next.status === "in_visit" &&
        next.providerId &&
        (current.status !== "in_visit" ||
          next.providerId !== current.providerId ||
          next.startsAt.getTime() !== current.startsAt.getTime() ||
          next.endsAt.getTime() !== current.endsAt.getTime())
      ) {
        const day = dayWindow(tehranIsoDate(now))!
        const [busy] = await tx
          .select({ id: appts.id })
          .from(appts)
          .where(
            and(
              eq(appts.providerId, next.providerId),
              eq(appts.status, "in_visit"),
              gte(appts.startsAt, day.from),
              ne(appts.id, id),
            ),
          )
          .limit(1)
        if (busy)
          throw new HttpError(409, "این ارائه‌دهنده الان مراجع دیگری داخل دارد — اول ویزیت او را تمام کنید")
      }

      // جابه‌جاییِ نوبتی که خدمت ثبت‌شده دارد (۲۰۲۶-۱۰-۱۰): خدمت‌ها هم با همان
      // فاصله جابه‌جا می‌شوند تا تاریخِ کار و تاریخِ نوبت از هم جدا نیفتند. چون
      // ماهِ تسویه را عوض می‌کند، فقط مدیر و فقط بین دو دورهٔ باز. پیش از
      // ثبتِ خودکارِ ویزیتِ لاین می‌آید تا آن رکوردِ تازه (`now`) دوباره جابه‌جا نشود.
      const shift = next.startsAt.getTime() - current.startsAt.getTime()
      if (shift !== 0) {
        const byAppt = eq(schema.serviceRecords.appointmentId, id)
        const [hasRecord] = await tx
          .select({ id: schema.serviceRecords.id })
          .from(schema.serviceRecords)
          .where(byAppt)
          .limit(1)
        if (hasRecord) {
          if (!isHumanManager(session))
            throw new HttpError(403, "نوبتی که خدمت ثبت‌شده دارد را فقط مدیر جابه‌جا می‌کند")
          await assertRecordPeriodsOpen(tx, byAppt)
          const moved = await tx
            .update(schema.serviceRecords)
            .set({
              performedAt: sql`${schema.serviceRecords.performedAt} + make_interval(secs => ${shift / 1000})`,
              updatedAt: new Date(),
            })
            .where(byAppt)
            .returning({ id: schema.serviceRecords.id })
          await assertRecordPeriodsOpen(tx, byAppt)
          await logAudit(tx, session, {
            action: "update",
            entity: "appointment",
            entityId: id,
            diff: { recordsShiftedMs: shift, records: moved.length },
          })
        }
      }

      // پرداخت‌ها هم با نوبت (v2.00): ردیف‌هایی که در روزِ قبلیِ نوبت نشسته‌اند به
      // صندوقِ روزِ تازه می‌روند — همان قاعدهٔ `PATCH /payments/:id {cashDay}`.
      const fromDay = tehranIsoDate(current.startsAt)
      const toDay = tehranIsoDate(next.startsAt)
      if (body.movePayments && fromDay !== toDay) {
        if (!isHumanManager(session)) throw new HttpError(403, "جابه‌جاییِ پرداخت‌ها فقط با حساب مدیر انجام می‌شود")
        if (toDay > tehranIsoDate(now)) throw new HttpError(400, "پرداخت را نمی‌شود به صندوقِ روزِ آینده برد")
        const window = dayWindow(fromDay)!
        for (const d of [fromDay, toDay].sort()) await lockCashDay(tx, session.tid, d, true)
        const movedPayments = await tx
          .update(schema.payments)
          .set({
            createdAt: toDay === tehranIsoDate(now) ? now : cashDayInstant(toDay),
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.payments.appointmentId, id),
              gte(schema.payments.createdAt, window.from),
              lt(schema.payments.createdAt, window.to),
            ),
          )
          .returning({ id: schema.payments.id })
        if (movedPayments.length) {
          const { restampLedgerBusinessDayForAppointment } = await import("@/lib/cash-ledger")
          await restampLedgerBusinessDayForAppointment(tx, {
            tenantId: session.tid,
            appointmentId: id,
            businessDay: toDay,
          })
          await logAudit(tx, session, {
            action: "update",
            entity: "appointment",
            entityId: id,
            diff: { paymentsCashDay: { from: fromDay, to: toDay }, payments: movedPayments.map((p) => p.id) },
          })
        }
      }

      // پایان ویزیت باید تکلیف کار را روشن کند (تصمیم مالک ۲۰۲۶-۰۸-۱۰): بدون
      // حتی یک خدمتِ ثبت‌شده معلوم نیست چه انجام شده و چه باید گرفته شود.
      // «مشاورهٔ بدون هزینه» هم یک خدمت با مبلغ صفر است، نه ویزیت خالی.
      // هر گذار به `done` (فاز ۳) — `booked → done` مستقیم این گارد را دور می‌زد
      //
      // استثنا: ویزیتِ بازماندهٔ روزهای قبل (v1.75). این گارد با ویزیت‌های
      // قدیمیِ بی‌ارائه‌دهنده بن‌بست می‌ساخت: بدون ارائه‌دهنده خدمت ثبت
      // نمی‌شود، بدون خدمت هم ویزیت بسته نمی‌شود. کسی که روزها قبل داخل رفته
      // دیگر «الان» مراجعی نیست؛ بستنش پاک‌سازی است نه پایانِ کارِ زنده.
      const stale = current.startsAt < dayWindow(tehranIsoDate(now))!.from
      if (next.status === "done" && current.status !== "done" && !stale) {
        const [recorded] = await tx
          .select({ id: schema.serviceRecords.id })
          .from(schema.serviceRecords)
          .where(eq(schema.serviceRecords.appointmentId, id))
          .limit(1)
        if (!recorded) {
          // «مراجع خود لاین» (v2.06): بدون خدمت، بدون رکورد، بدون اثر حسابداری
          if (current.ownLineClient) {
            // عمداً خالی — چک‌این/خدمت لازم نیست
          } else {
            // ویزیت مراجع لاین (v1.82، مسیر قدیمی): خدمتِ صفرریالی خودش ثبت و تأیید می‌شود
            const [svc] = current.serviceId
              ? await tx
                  .select({ name: schema.serviceCatalog.name, lineId: schema.serviceCatalog.lineId })
                  .from(schema.serviceCatalog)
                  .where(eq(schema.serviceCatalog.id, current.serviceId))
                  .limit(1)
              : []
            if (current.serviceId && svc?.name === LINE_VISIT_SERVICE_NAME && next.providerId) {
              // همان قفل سخت POST /service-records — مسیر خودکار ویزیت لاین دور نمی‌زند
              assertPatientFileAllowsClinical({ fileStatus: current.patientFileStatus })
              await tx.insert(schema.serviceRecords).values({
                tenantId: session.tid,
                patientId: current.patientId,
                serviceId: current.serviceId,
                providerId: next.providerId,
                lineId: svc.lineId,
                appointmentId: id,
                performedAt: now,
                amount: 0,
                discount: 0,
                confirmedAt: now,
                confirmedBy: session.uid,
              })
            } else {
              throw new HttpError(409, "اول خدمت این ویزیت را ثبت کنید — بدون خدمت، ویزیت بسته نمی‌شود")
            }
          }
        }
      }

      if (occupiesSlot(next.status)) {
        const duplicate = await findExactAppointmentDuplicate(tx, {
          patientId: current.patientId,
          serviceId: current.serviceId,
          providerId: next.providerId,
          start: next.startsAt,
          end: next.endsAt,
          excludeId: id,
        })
        if (duplicate) {
          throw new HttpError(409, "برای این بیمار و خدمت در همین زمان نوبت ثبت شده است")
        }
        // تداخل ارائه‌دهنده عمداً چک نمی‌شود (v1.81): چند نوبت در یک ساعت مجاز است
      }

      const [updated] = await tx
        .update(appts)
        .set({ ...next, custom, updatedAt: new Date() })
        .where(eq(appts.id, id))
        .returning()
      if (!updated) throw new HttpError(409, "به‌روزرسانی نوبت انجام نشد")

      if (next.prepaidAmount !== current.prepaidAmount || next.status !== current.status) {
        const { bridgePrepaidLedger } = await import("@/lib/cash-ledger-write")
        await bridgePrepaidLedger(tx, {
          tenantId: session.tid,
          appointmentId: id,
          appointmentStartsAt: next.startsAt,
          prepaidAmount: next.prepaidAmount ?? 0,
          status: next.status,
          createdBy: session.uid,
        })
      }

      // نوبتِ ازدست‌رفته → پیگیریِ `rebook` (v1.32). فقط لغو/غیبت واقعی
      // (`triggersRebookRecall`) — `expired` عمداً صف پیگیری نمی‌سازد (LAZ-68).
      if (
        triggersRebookRecall(next.status) &&
        !triggersRebookRecall(current.status) &&
        !recallSuppressed(
          {
            recallsEnabled: current.lineRecallsEnabled ?? true,
            ownsClients: current.lineOwnsClients ?? false,
          },
          current.originLineId,
          current.serviceLineId ?? "",
        )
      ) {
        const [existing] = await tx
          .select({ id: schema.recalls.id })
          .from(schema.recalls)
          .where(
            and(
              eq(schema.recalls.patientId, current.patientId),
              eq(schema.recalls.kind, "rebook"),
              // هر دو وضعیت فعال؛ تعویق نباید اجازهٔ rebook دوم بدهد
              inArray(schema.recalls.state, [...OPEN_RECALL_STATES]),
            ),
          )
          .limit(1)
        if (!existing) {
          // ضامنِ دوم: ایندکسِ یکتای جزئی `recalls_tenant_patient_rebook_unique`.
          // درج داخل savepoint (`tx.transaction`) است چون `23505` کلِ تراکنش را
          // می‌سوزاند و لغوِ نوبت نباید به‌خاطر مسابقه‌ای که نتیجه‌اش همان
          // «ردیف هست» است شکست بخورد — تکراری یعنی کار انجام شده، نه خطا.
          try {
            await tx.transaction(async (sp) => {
              const [inserted] = await sp
                .insert(schema.recalls)
                .values({
                  tenantId: session.tid,
                  patientId: current.patientId,
                  serviceRecordId: null,
                  kind: "rebook",
                  dueDate: new Date(),
                })
                .returning({ id: schema.recalls.id })
              // درجِ جانبی هم ردِ ممیزی می‌خواهد — مثل خودِ به‌روزرسانی نوبت
              await logAudit(sp, session, {
                action: "create",
                entity: "recall",
                entityId: inserted.id,
                diff: { kind: "rebook", patientId: current.patientId, fromAppointment: id },
              })
            })
          } catch (error) {
            if (!isUniqueViolation(error)) throw error
          }
        }
      }

      if (next.status === "done" && current.status !== "done") {
        await queueVisitSurvey(tx, session, {
          appointmentId: id,
          patientId: current.patientId,
          patientName: current.patientName,
          patientPhone: current.patientPhone,
        })
      }

      // Phase C SMS — cancel / reschedule (defaults OFF via auto_enabled).
      // Separate helper from booking-confirm enqueue (Brief B) to avoid collisions.
      const goingCanceled =
        next.status === "canceled" && current.status !== "canceled"
      if (goingCanceled) {
        await suppressQueuedAppointmentReminder(tx, id)
        await enqueueAppointmentCancelledSms(tx, session, {
          appointmentId: id,
          patientName: current.patientName,
          patientPhone: current.patientPhone,
          startsAt: current.startsAt,
        })
      } else if (next.startsAt.getTime() !== current.startsAt.getTime()) {
        await enqueueAppointmentRescheduledSms(tx, session, {
          appointmentId: id,
          patientName: current.patientName,
          patientPhone: current.patientPhone,
          startsAt: next.startsAt,
        })
      }

      await logAudit(tx, session, {
        action: "update",
        entity: "appointment",
        entityId: id,
        // `custom` هم باید در diff بیاید — diffOf فقط روی کلیدهای شیء دوم می‌چرخد
        diff: diffOf(
          { ...current, startsAt: current.startsAt.toISOString(), endsAt: current.endsAt.toISOString() },
          {
            ...next,
            custom,
            startsAt: next.startsAt.toISOString(),
            endsAt: next.endsAt.toISOString(),
          },
        ),
      })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
    throw error
  }
}, ["management", "secretary", "line", "sales"])

/** حذف کامل نوبت — برای لغو معمولی وضعیت `canceled` بگذارید (رد پیگیری می‌ماند) */
export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  try {
    const removed = await withTenant(session.tid, async (tx) => {
      const [visible] = await tx
        .select({ id: appts.id })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .where(and(eq(appts.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
      if (!visible) throw new HttpError(404, "نوبت پیدا نشد")
      const [row] = await tx.delete(appts).where(eq(appts.id, id)).returning()
      await logAudit(tx, session, { action: "delete", entity: "appointment", entityId: id, diff: row })
      return row
    })
    return NextResponse.json(removed)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    // نوبتی که پرداخت یا خدمت ثبت‌شده دارد `FK` می‌خورد؛ بدون این، کاربر به‌جای
    // پیام روشن یک ۵۰۰ می‌دید (همان الگوی `DELETE /consumables/:id`)
    const code = pgCode(error) ?? pgCode((error as { cause?: unknown }).cause)
    if (code === "23503")
      return jsonError(409, "این نوبت پرداخت یا خدمت ثبت‌شده دارد و حذف‌شدنی نیست — لغوش کنید")
    throw error
  }
}, ["management", "secretary"])
