// صف + ارسال یک یادآوری پیامکی برای یک نوبت (دکمهٔ ردیفی منشی).
// کلیک دکمه همان تأیید صریح ارسال است.
import { and, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import {
  isSmsQuietHoursFailure,
  reminderBody,
  sendSms,
  serviceLineOf,
  smsBrandName,
  smsConfigured,
} from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import { renderSmsTemplate, smsTemplatesOf } from "@/lib/sms-templates"
import { ownerWriteScope } from "@/lib/scope"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog
const outbox = schema.smsOutbox

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  if (session.uid === null) return jsonError(403, "ارسال فقط با حساب کاربری")
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  if (!smsConfigured()) return jsonError(409, "سرویس پیامک پیکربندی نشده است")

  try {
    const prepared = await withTenant(session.tid, async (tx) => {
      const [row] = await tx
        .select({
          id: appts.id,
          status: appts.status,
          startsAt: appts.startsAt,
          remindSms: appts.remindSms,
          patientName: patients.name,
          patientPhone: patients.phone,
          serviceName: services.name,
        })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .leftJoin(services, eq(services.id, appts.serviceId))
        .where(and(eq(appts.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: appts })

      if (!row) throw new HttpError(404, "نوبت پیدا نشد")
      if (row.status !== "booked" && row.status !== "confirmed") {
        throw new HttpError(409, "فقط نوبتِ باز یادآوری می‌شود")
      }
      if (!row.patientPhone) throw new HttpError(409, "شمارهٔ بیمار ثبت نشده")

      const [existing] = await tx
        .select({ id: outbox.id, status: outbox.status, body: outbox.body, lineNumber: outbox.lineNumber })
        .from(outbox)
        .where(and(eq(outbox.appointmentId, id), eq(outbox.kind, "appointment_reminder")))
        .limit(1)
        .for("update")

      if (existing?.status === "sent") return { alreadySent: true as const, outboxId: existing.id }
      if (existing?.status === "sending") throw new HttpError(409, "همین الان در حال ارسال است")

      const [tenant] = await tx
        .select({ name: schema.tenants.name, config: schema.tenants.config })
        .from(schema.tenants)
        .limit(1)
      if (!isAutoSmsEnabled(tenant?.config, "appointment_reminder")) {
        throw new HttpError(409, "یادآوری پیامکی نوبت در تنظیمات خاموش است")
      }
      if (!row.remindSms) throw new HttpError(409, "یادآوری پیامکی این نوبت خاموش است")
      const templates = smsTemplatesOf(tenant?.config)
      const serviceBit = row.serviceName ? ` ${row.serviceName}` : ""
      const body =
        renderSmsTemplate(templates.appointment_reminder, {
          name: row.patientName,
          clinic: smsBrandName(tenant?.name),
          service: serviceBit,
          date: formatJalaliLong(row.startsAt),
          time: toPersianDigits(formatTehranTime(row.startsAt)),
        }) ||
        reminderBody({
          clinicName: smsBrandName(tenant?.name),
          patientName: row.patientName,
          startsAt: row.startsAt,
          serviceName: row.serviceName,
        })
      const line = serviceLineOf(tenant?.config)

      let outboxId = existing?.id
      if (!outboxId) {
        const inserted = await tx
          .insert(outbox)
          .values(
            smsOutboxValues({
              tenantId: session.tid,
              kind: "appointment_reminder",
              toPhone: row.patientPhone,
              body,
              lineNumber: line,
              appointmentId: id,
              createdBy: session.uid,
              status: "sending" as const,
            }),
          )
          .onConflictDoNothing({
            target: [outbox.appointmentId, outbox.kind],
            where: sql`appointment_id is not null and kind = 'appointment_reminder'`,
          })
          .returning({ id: outbox.id })
        outboxId = inserted[0]?.id
        if (!outboxId) {
          const [again] = await tx
            .select({ id: outbox.id, status: outbox.status })
            .from(outbox)
            .where(and(eq(outbox.appointmentId, id), eq(outbox.kind, "appointment_reminder")))
            .limit(1)
          if (again?.status === "sent") return { alreadySent: true as const, outboxId: again.id }
          if (!again) throw new HttpError(500, "صف پیامک ساخته نشد")
          outboxId = again.id
          await tx.update(outbox).set({ status: "sending", body, updatedAt: new Date() }).where(eq(outbox.id, outboxId))
        }
      } else {
        await tx.update(outbox).set({ status: "sending", body, updatedAt: new Date() }).where(eq(outbox.id, outboxId))
      }

      return {
        alreadySent: false as const,
        outboxId: outboxId!,
        phone: row.patientPhone,
        body,
        line,
      }
    })

    if (prepared.alreadySent) return NextResponse.json({ status: "sent", outboxId: prepared.outboxId })

    const send = await sendSms(prepared.phone, prepared.body, prepared.line, {
      category: "operational",
    })
    const now = new Date()

    await withTenant(session.tid, async (tx) => {
      if (!send.ok) {
        const deferred = isSmsQuietHoursFailure(send)
        await tx
          .update(outbox)
          .set({
            status: deferred ? "queued" : "failed",
            error: send.error,
            updatedAt: now,
          })
          .where(eq(outbox.id, prepared.outboxId))
        await logAudit(tx, session, {
          action: "update",
          entity: "sms_outbox",
          entityId: prepared.outboxId,
          diff: {
            kind: "appointment_reminder",
            status: deferred ? "queued" : "failed",
            deferred,
          },
        })
        return
      }
      await tx
        .update(outbox)
        .set({
          status: "sent",
          body: send.text ?? prepared.body,
          sentAt: now,
          providerMessageId: send.providerMessageId,
          error: null,
          updatedAt: now,
        })
        .where(eq(outbox.id, prepared.outboxId))
      await logAudit(tx, session, {
        action: "update",
        entity: "sms_outbox",
        entityId: prepared.outboxId,
        diff: { kind: "appointment_reminder", status: "sent", appointmentId: id },
      })
    })

    if (!send.ok) {
      if (isSmsQuietHoursFailure(send)) {
        return NextResponse.json({
          status: "queued",
          outboxId: prepared.outboxId,
          reason: send.error,
        })
      }
      return jsonError(502, send.error || "ارسال ناموفق بود")
    }
    return NextResponse.json({ status: "sent", outboxId: prepared.outboxId })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
