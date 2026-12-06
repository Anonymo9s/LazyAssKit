import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { findExactAppointmentDuplicate, lockAppointments } from "@/lib/appointment-db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { ownerWriteScope } from "@/lib/scope"

const waitlist = schema.waitlistEntries
const appts = schema.appointments
const patients = schema.patients
const providers = schema.providers

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  try {
    const result = await withTenant(session.tid, async (tx) => {
      const [row] = await tx
        .select()
        .from(waitlist)
        .where(eq(waitlist.id, id))
        .limit(1)
        .for("update")
      if (!row) throw new HttpError(404, "ردیف صف پیدا نشد")
      if (row.status !== "offered") throw new HttpError(409, "اول زمان را پیشنهاد دهید")
      if (!row.offeredStartsAt || !row.offeredEndsAt || !row.providerId) {
        throw new HttpError(409, "زمان یا ارائه‌دهندهٔ پیشنهادی کامل نیست")
      }
      if (!row.patientId) throw new HttpError(409, "برای تبدیل به نوبت، بیمار را به ردیف وصل کنید")

      const [patient] = await tx
        .select({ id: patients.id })
        .from(patients)
        .where(and(eq(patients.id, row.patientId), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
      if (!patient) throw new HttpError(400, "بیمار پیدا نشد")

      const [pv] = await tx
        .select({ lineId: providers.lineId })
        .from(providers)
        .where(eq(providers.id, row.providerId))
        .limit(1)
      if (!pv) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")

      await lockAppointments(tx, session.tid)
      const duplicate = await findExactAppointmentDuplicate(tx, {
        patientId: row.patientId,
        serviceId: row.serviceId,
        providerId: row.providerId,
        start: row.offeredStartsAt,
        end: row.offeredEndsAt,
      })
      if (duplicate) throw new HttpError(409, "برای این بیمار در همین زمان نوبت ثبت شده است")

      const note = row.note?.trim() || "نوبت از صف انتظار"
      const [appt] = await tx
        .insert(appts)
        .values({
          tenantId: session.tid,
          patientId: row.patientId,
          serviceId: row.serviceId,
          providerId: row.providerId,
          startsAt: row.offeredStartsAt,
          endsAt: row.offeredEndsAt,
          status: "booked",
          note,
          remindSms: true,
        })
        .returning()

      const [updated] = await tx
        .update(waitlist)
        .set({
          status: "accepted",
          appointmentId: appt.id,
          updatedAt: new Date(),
        })
        .where(eq(waitlist.id, id))
        .returning()

      await logAudit(tx, session, {
        action: "update",
        entity: "waitlist_entry",
        entityId: id,
        diff: { status: "accepted", appointmentId: appt.id },
      })
      await logAudit(tx, session, {
        action: "create",
        entity: "appointment",
        entityId: appt.id,
        diff: { waitlistId: id, patientId: row.patientId },
      })

      return { waitlist: updated, appointment: appt }
    })
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])