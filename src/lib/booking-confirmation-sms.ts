/**
 * Booking confirmation SMS — queue on appointment create when auto_enabled + remindSms.
 * Separate from cancel/reschedule (`sms-appointment-lifecycle.ts` on PATCH).
 * Kind registered in SMS_KIND_REGISTRY; unique index per appointment.
 */
import { sql } from "drizzle-orm"
import { schema } from "@/db"
import type { withTenant } from "@/db"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { serviceLineOf } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import {
  DEFAULT_SMS_TEMPLATES,
  renderSmsTemplate,
  smsTemplatesOf,
} from "@/lib/sms-templates"

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0]
type Session = { tid: string; uid: string | null }

export const BOOKING_CONFIRM_KIND = "booking_confirmation" as const

/** Vars for this kind: FA keys + Latin aliases (`name`/`date`/`time`). */
export function bookingConfirmationVars(
  patientName: string,
  startsAt: Date | string,
): Record<string, string> {
  const نام = patientName
  const تاریخ = formatJalaliLong(startsAt)
  const ساعت = formatTehranTime(startsAt)
  return { نام, تاریخ, ساعت, name: نام, date: تاریخ, time: ساعت }
}

/** Single body source: default template + the vars above (no parallel hard-coded sentence). */
export function bookingConfirmationBody(input: {
  patientName: string
  startsAt: Date | string
}): string {
  return renderSmsTemplate(
    DEFAULT_SMS_TEMPLATES.booking_confirmation,
    bookingConfirmationVars(input.patientName, input.startsAt),
  )
}

/**
 * Idempotent insert of one confirmation outbox row per appointment.
 * Queue only (send via existing send-queued path). Caller must wrap in a
 * savepoint so enqueue failures never abort appointment create.
 */
export async function ensureBookingConfirmationQueued(
  tx: Tx,
  session: Session,
  input: {
    appointmentId: string
    patientName: string
    patientPhone: string | null
    startsAt: Date
    remindSms: boolean
  },
): Promise<{ queued: boolean }> {
  if (!input.remindSms || !input.patientPhone) return { queued: false }

  const [tenant] = await tx
    .select({ config: schema.tenants.config })
    .from(schema.tenants)
    .limit(1)
  if (!isAutoSmsEnabled(tenant?.config, BOOKING_CONFIRM_KIND)) return { queued: false }

  const templates = smsTemplatesOf(tenant?.config)
  const vars = bookingConfirmationVars(input.patientName, input.startsAt)
  const rendered = renderSmsTemplate(templates.booking_confirmation, vars)
  // Empty / only-unknown placeholders → default body (never silently skip queue).
  const body =
    rendered ||
    bookingConfirmationBody({ patientName: input.patientName, startsAt: input.startsAt })
  if (!body) return { queued: false }

  const inserted = await tx
    .insert(schema.smsOutbox)
    .values(
      smsOutboxValues({
        tenantId: session.tid,
        kind: BOOKING_CONFIRM_KIND,
        toPhone: input.patientPhone,
        body,
        lineNumber: serviceLineOf(tenant?.config),
        appointmentId: input.appointmentId,
        createdBy: session.uid,
      }),
    )
    .onConflictDoNothing({
      target: [schema.smsOutbox.appointmentId],
      where: sql`appointment_id is not null and kind = 'booking_confirmation'`,
    })
    .returning({ id: schema.smsOutbox.id })

  return { queued: inserted.length > 0 }
}
