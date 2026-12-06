/**
 * Phase C appointment lifecycle SMS — cancel / reschedule enqueue.
 * Separate from booking-confirmation enqueue (Brief B) and reminder batch.
 */
import { and, eq, inArray, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { schema } from "@/db"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { serviceLineOf } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { renderSmsTemplate, smsTemplatesOf } from "@/lib/sms-templates"

type Session = { tid: string; uid: string | null }

/** Queued/sending reminder → failed so send-queued will not claim it. */
export const SMS_REMINDER_SUPPRESSED_ON_CANCEL = "appointment_cancelled"

function lifecycleVars(patientName: string, startsAt: Date): Record<string, string> {
  const date = formatJalaliLong(startsAt)
  const time = formatTehranTime(startsAt)
  return {
    نام: patientName,
    تاریخ: date,
    ساعت: time,
    name: patientName,
    date,
    time,
  }
}

export async function suppressQueuedAppointmentReminder(
  tx: Tx,
  appointmentId: string,
): Promise<number> {
  const updated = await tx
    .update(schema.smsOutbox)
    .set({
      status: "failed",
      error: SMS_REMINDER_SUPPRESSED_ON_CANCEL,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.smsOutbox.appointmentId, appointmentId),
        eq(schema.smsOutbox.kind, "appointment_reminder"),
        inArray(schema.smsOutbox.status, ["queued", "sending"]),
      ),
    )
    .returning({ id: schema.smsOutbox.id })
  return updated.length
}

export async function enqueueAppointmentCancelledSms(
  tx: Tx,
  session: Session,
  input: {
    appointmentId: string
    patientName: string
    patientPhone: string | null
    startsAt: Date
  },
): Promise<{ queued: boolean }> {
  if (!input.patientPhone) return { queued: false }
  const [tenant] = await tx
    .select({ config: schema.tenants.config })
    .from(schema.tenants)
    .limit(1)
  if (!isAutoSmsEnabled(tenant?.config, "appointment_cancelled")) return { queued: false }

  const templates = smsTemplatesOf(tenant?.config)
  const body = renderSmsTemplate(templates.appointment_cancelled, lifecycleVars(input.patientName, input.startsAt))
  if (!body) return { queued: false }

  const inserted = await tx
    .insert(schema.smsOutbox)
    .values({
      tenantId: session.tid,
      kind: "appointment_cancelled",
      toPhone: input.patientPhone,
      body,
      lineNumber: serviceLineOf(tenant?.config),
      appointmentId: input.appointmentId,
      createdBy: session.uid,
    })
    .onConflictDoNothing({
      target: [schema.smsOutbox.appointmentId],
      where: sql`appointment_id is not null and kind = 'appointment_cancelled'`,
    })
    .returning({ id: schema.smsOutbox.id })

  return { queued: inserted.length > 0 }
}

export async function enqueueAppointmentRescheduledSms(
  tx: Tx,
  session: Session,
  input: {
    appointmentId: string
    patientName: string
    patientPhone: string | null
    /** New slot — rendered into the body (natural key with unique index). */
    startsAt: Date
  },
): Promise<{ queued: boolean }> {
  if (!input.patientPhone) return { queued: false }
  const [tenant] = await tx
    .select({ config: schema.tenants.config })
    .from(schema.tenants)
    .limit(1)
  if (!isAutoSmsEnabled(tenant?.config, "appointment_rescheduled")) return { queued: false }

  const templates = smsTemplatesOf(tenant?.config)
  const body = renderSmsTemplate(
    templates.appointment_rescheduled,
    lifecycleVars(input.patientName, input.startsAt),
  )
  if (!body) return { queued: false }

  const inserted = await tx
    .insert(schema.smsOutbox)
    .values({
      tenantId: session.tid,
      kind: "appointment_rescheduled",
      toPhone: input.patientPhone,
      body,
      lineNumber: serviceLineOf(tenant?.config),
      appointmentId: input.appointmentId,
      createdBy: session.uid,
    })
    .onConflictDoNothing({
      target: [schema.smsOutbox.appointmentId, schema.smsOutbox.body],
      where: sql`appointment_id is not null and kind = 'appointment_rescheduled'`,
    })
    .returning({ id: schema.smsOutbox.id })

  return { queued: inserted.length > 0 }
}
