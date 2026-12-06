// صف‌کردن یادآوری‌های نوبت (v1.31) — پیش‌فرض همان `reminderCallDay` (پنج‌شنبه→شنبه)،
// `?day=` دلخواه.
//
// فقط نوبت‌های `booked`/`confirmed` که `remind_sms` دارند و بیمارشان شماره
// دارد. ایندکس یکتای `(appointment, kind='appointment_reminder')` صف‌کردنِ
// دوباره را بی‌اثر می‌کند (`onConflictDoNothing`) — دکمه را می‌شود هر چند بار
// زد. ارسال جداست: `POST /sms/send-queued`.
import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { dayWindow, reminderCallDay } from "@/lib/appointment"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { reminderBody, serviceLineOf, smsBrandName } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import { renderSmsTemplate, smsTemplatesOf } from "@/lib/sms-templates"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog

export const POST = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  // همان روزِ فهرست تماس یادآوری — نه تقویمِ فردا (پنج‌شنبه→شنبه)
  const dayParam = params.get("day") ?? reminderCallDay()
  const window = dayWindow(dayParam)
  if (!window) return jsonError(400, "روز نامعتبر است (YYYY-MM-DD)")

  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx
      .select({ name: schema.tenants.name, config: schema.tenants.config })
      .from(schema.tenants)
      .limit(1)
    if (!isAutoSmsEnabled(tenant?.config, "appointment_reminder")) {
      return { queued: 0, candidates: 0, disabled: true as const }
    }
    const serviceLine = serviceLineOf(tenant?.config)
    const templates = smsTemplatesOf(tenant?.config)

    const rows = await tx
      .select({
        id: appts.id,
        startsAt: appts.startsAt,
        patientName: patients.name,
        patientPhone: patients.phone,
        serviceName: services.name,
      })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .where(
        and(
          gte(appts.startsAt, window.from),
          lt(appts.startsAt, window.to),
          inArray(appts.status, ["booked", "confirmed"]),
          eq(appts.remindSms, true),
          isNotNull(patients.phone),
        ),
      )
      .orderBy(appts.startsAt)

    if (!rows.length) return { queued: 0, candidates: 0 }

    const inserted = await tx
      .insert(schema.smsOutbox)
      .values(
        rows.map((r) =>
          smsOutboxValues({
            tenantId: session.tid,
            kind: "appointment_reminder" as const,
            toPhone: r.patientPhone as string,
            body:
              renderSmsTemplate(templates.appointment_reminder, {
                name: r.patientName,
                clinic: smsBrandName(tenant?.name),
                service: r.serviceName ? ` ${r.serviceName}` : "",
                date: formatJalaliLong(r.startsAt),
                time: toPersianDigits(formatTehranTime(r.startsAt)),
              }) ||
              reminderBody({
                clinicName: smsBrandName(tenant?.name),
                patientName: r.patientName,
                startsAt: r.startsAt,
                serviceName: r.serviceName,
              }),
            // خطِ خدماتیِ تنظیمات، نه `SMS_SENDER` محیط (v1.50): عوض‌کردن خط
            // باید از رابط کاربری ممکن باشد، نه با متغیر محیطی و `restart`
            lineNumber: serviceLine,
            appointmentId: r.id,
            createdBy: session.uid,
          }),
        ),
      )
      // صف‌شدهٔ قبلی سرِ جایش می‌ماند — دکمهٔ دوباره یعنی «جاافتاده‌ها»
      .onConflictDoNothing({
        target: [schema.smsOutbox.appointmentId, schema.smsOutbox.kind],
        // شرطِ ایندکسِ جزئی — بدون آن پستگرس هدفِ conflict را پیدا نمی‌کند
        where: sql`appointment_id is not null and kind = 'appointment_reminder'`,
      })
      .returning({ id: schema.smsOutbox.id })

    if (inserted.length) {
      await logAudit(tx, session, {
        action: "create",
        entity: "sms_outbox",
        entityId: inserted[0].id,
        diff: { kind: "appointment_reminder", day: dayParam, queued: inserted.length },
      })
    }
    return { queued: inserted.length, candidates: rows.length }
  })

  return NextResponse.json(result)
// ⚠️ `sms_cron` عمداً برداشته شد (v1.50، تصمیم مالک ۲۰۲۶-۰۸-۲۵). هیچ زمان‌بندی
// نباید پیامک صف کند یا بفرستد — همه‌اش از صفحهٔ پیگیری و با تأیید آدم.
}, ["management", "secretary"])
