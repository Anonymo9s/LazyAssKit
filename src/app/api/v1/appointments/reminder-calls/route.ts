// نوبت‌های روزِ یادآوری (فردا؛ پنج‌شنبه → شنبه) برای تماسِ منشی (۲۰۲۶-۰۹-۳۰).
//
// برخلاف `GET /appointments` شماره تماس را برمی‌گرداند — چون کارِ این فهرست
// **زنگ زدن** است. به همین دلیل فقط یک روزِ ثابت، و فقط برای آدمِ پشتِ میز
// (مدیر انسانی یا منشی)، نه توکن.
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { dayWindow, reminderCallDay } from "@/lib/appointment"
import { jsonError, withAuth } from "@/lib/api-utils"
import { ownerScope } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"
import { isAutoSmsEnabled } from "@/lib/sms-auto"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog
const providers = schema.providers
const callers = schema.users

export const GET = withAuth(async (_request, { session }) => {
  if (!isHumanManager(session) && !(session.role === "secretary" && session.uid !== null)) {
    return jsonError(403, "این فهرست فقط برای منشی و مدیر است")
  }
  const day = reminderCallDay()
  const window = dayWindow(day)
  if (!window) return jsonError(500, "روز یادآوری محاسبه نشد")

  const { reminderSmsEnabled, rows } = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx
      .select({ config: schema.tenants.config })
      .from(schema.tenants)
      .limit(1)
    const list = await tx
      .select({
        id: appts.id,
        patientId: appts.patientId,
        patientName: patients.name,
        patientCode: patients.code,
        patientPhone: patients.phone,
        serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then 'مراجع خود لاین' end, ${appts.note}, 'نوبت')`,
        providerName: providers.name,
        startsAt: appts.startsAt,
        status: appts.status,
        remindSms: appts.remindSms,
        reminderCall: appts.reminderCall,
        reminderCallAt: appts.reminderCallAt,
        reminderCallByName: callers.name,
        smsStatus: sql<"queued" | "sending" | "sent" | "failed" | null>`(
          select o.status from sms_outbox o
          where o.appointment_id = ${appts.id} and o.kind = 'appointment_reminder'
          order by o.created_at desc, o.id desc
          limit 1
        )`,
      })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .leftJoin(providers, eq(providers.id, appts.providerId))
      .leftJoin(callers, eq(callers.id, appts.reminderCallBy))
      .where(
        and(
          // Day window only — not `new Date()` — or today's leftover bookings
          // leak under tomorrow's reminder title.
          gte(appts.startsAt, window.from),
          lt(appts.startsAt, window.to),
          inArray(appts.status, ["booked", "confirmed"]),
          ownerScope(session, patients.originLineId),
        ),
      )
      .orderBy(asc(appts.startsAt), appts.id)
    return { reminderSmsEnabled: isAutoSmsEnabled(tenant?.config, "appointment_reminder"), rows: list }
  })
  return NextResponse.json({ day, reminderSmsEnabled, rows })
}, ["management", "secretary"])

