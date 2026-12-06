import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { canTransitionRecallState } from "@/lib/recall"
import { recallResolveSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"

const recalls = schema.recalls
const events = schema.recallEvents
const patients = schema.patients

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const parsed = recallResolveSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const { state, resolution } = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // قفل ردیف — دو resolve هم‌زمان وگرنه گذار تکراری/متناقض ثبت می‌شد
      const [current] = await tx
        .select({ id: recalls.id, state: recalls.state, assigneeId: recalls.assigneeId })
        .from(recalls)
        .innerJoin(patients, eq(patients.id, recalls.patientId))
        .where(and(eq(recalls.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: recalls })
      if (!current) throw new HttpError(404, "یادآوری پیدا نشد")
      if (!canTransitionRecallState(current.state, state)) {
        throw new HttpError(400, `گذار از «${current.state}» به «${state}» مجاز نیست`)
      }

      const [updated] = await tx
        .update(recalls)
        .set({
          state,
          resolution: resolution !== undefined ? resolution : undefined,
          resolvedBy: session.uid,
          updatedAt: new Date(),
        })
        .where(eq(recalls.id, id))
        .returning()
      if (!updated) throw new HttpError(409, "به‌روزرسانی یادآوری انجام نشد")

      const [event] = await tx
        .insert(events)
        .values({
          tenantId: session.tid,
          recallId: id,
          kind: "result",
          outcome: "dismissed",
          note: resolution ?? null,
          assigneeId: current.assigneeId,
          createdBy: session.uid,
        })
        .returning({ id: events.id })

      await logAudit(tx, session, {
        action: "update",
        entity: "recall",
        entityId: id,
        diff: { state: { from: current.state, to: state }, resolution },
      })
      await logAudit(tx, session, {
        action: "create",
        entity: "recall_event",
        entityId: event.id,
        diff: { recallId: id, kind: "result", outcome: "dismissed" },
      })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
},
// قرارداد: «نوتیف به فروش/مدیریت → تصمیم دستی» — sales عامل اصلی پیگیری است.
// فهرست صریح تا نقش ناشناختهٔ آینده خودکار مجوز نگیرد (fail-closed).
["management", "secretary", "sales", "line"])
