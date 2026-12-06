// ثبت نتیجهٔ تماس یادآوری نوبت (۲۰۲۶-۰۹-۳۰): «زنگ زدیم» یا «جواب نداد».
// هیچ پیامکی نمی‌فرستد؛ فقط یک نشان روی نوبت است.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { reminderCallSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"

const appts = schema.appointments
const patients = schema.patients

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  if (session.uid === null) return jsonError(403, "ثبت تماس فقط با حساب کاربری انجام می‌شود")
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = reminderCallSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [current] = await tx
        .select({ id: appts.id, status: appts.status, reminderCall: appts.reminderCall })
        .from(appts)
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .where(and(eq(appts.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: appts })
      if (!current) throw new HttpError(404, "نوبت پیدا نشد")
      if (current.status !== "booked" && current.status !== "confirmed") {
        throw new HttpError(409, "فقط نوبتِ باز یادآوری می‌شود")
      }
      const now = new Date()
      const [updated] = await tx
        .update(appts)
        .set({
          reminderCall: parsed.data.result,
          reminderCallAt: now,
          reminderCallBy: session.uid,
          updatedAt: now,
        })
        .where(eq(appts.id, id))
        .returning({ id: appts.id, reminderCall: appts.reminderCall, reminderCallAt: appts.reminderCallAt })
      await logAudit(tx, session, {
        action: "update",
        entity: "appointment",
        entityId: id,
        diff: { reminderCall: { from: current.reminderCall, to: parsed.data.result } },
      })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
