// ویرایش برنامهٔ پیگیری: اولویت، مسئول و زمان تماس بعدی.
//
// این مسیر رویداد تماس نمی‌سازد؛ فرادادهٔ برنامه‌ریزی نباید گزارش تلاش تماس یا
// سطل «منتظر نتیجه» را تغییر دهد. `days` فقط برای سازگاری دکمه‌های سریع قدیمی
// نگه داشته شده است.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isClosedRecallState } from "@/lib/recall"
import { recallPatchSchema } from "@/lib/schemas"
import { canAssignRecallTo, ownerWriteScope } from "@/lib/scope"

const recalls = schema.recalls
const patients = schema.patients
const users = schema.users

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const parsed = recallPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const body = parsed.data
    const now = Date.now()
    const due = body.nextContactAt
      ? new Date(body.nextContactAt)
      : body.days
        ? new Date(now + body.days * 86_400_000)
        : undefined

    if (due && due.getTime() <= now) {
      return jsonError(400, "زمان تماس بعدی باید در آینده باشد")
    }

    try {
      const row = await withTenant(session.tid, async (tx) => {
        // همین قفل را مسیر ثبت نوبت هم روی recall می‌گیرد؛ تعویق و رزرو هم‌زمان
        // بنابراین به‌ترتیب اجرا می‌شوند و پیگیری بسته دوباره باز نمی‌شود.
        const [current] = await tx
          .select({
            id: recalls.id,
            state: recalls.state,
            dueDate: recalls.dueDate,
            priority: recalls.priority,
            assigneeId: recalls.assigneeId,
            originLineId: patients.originLineId,
          })
          .from(recalls)
          .innerJoin(patients, eq(patients.id, recalls.patientId))
          .where(and(eq(recalls.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
          .for("update", { of: recalls })

        if (!current) throw new HttpError(404, "پیگیری پیدا نشد")
        if (isClosedRecallState(current.state)) {
          throw new HttpError(409, "پیگیری بسته‌شده قابل تغییر نیست")
        }

        if (body.assigneeId !== undefined) {
          const [target] = await tx
            .select({
              id: users.id,
              role: users.role,
              lineId: users.lineId,
              active: users.active,
            })
            .from(users)
            .where(and(eq(users.id, body.assigneeId), eq(users.tenantId, session.tid)))
            .limit(1)

          if (!target || !canAssignRecallTo(session, current.originLineId, target)) {
            throw new HttpError(400, "مسئول پیگیری برای این پرونده مجاز نیست")
          }
        }

        const nextState = due ? "snoozed" : current.state
        const changed =
          due !== undefined ||
          (body.priority !== undefined && body.priority !== current.priority) ||
          (body.assigneeId !== undefined && body.assigneeId !== current.assigneeId)

        if (!changed) return current

        const [updated] = await tx
          .update(recalls)
          .set({
            state: due ? "snoozed" : undefined,
            dueDate: due,
            priority: body.priority,
            assigneeId: body.assigneeId,
            updatedAt: new Date(),
          })
          .where(eq(recalls.id, id))
          .returning()

        const diff: Record<string, unknown> = {}
        if (nextState !== current.state) diff.state = [current.state, nextState]
        if (due) diff.nextContactAt = [current.dueDate.toISOString(), due.toISOString()]
        if (body.priority !== undefined && body.priority !== current.priority) {
          diff.priority = [current.priority, body.priority]
        }
        if (body.assigneeId !== undefined && body.assigneeId !== current.assigneeId) {
          diff.assigneeId = [current.assigneeId, body.assigneeId]
        }

        await logAudit(tx, session, {
          action: "update",
          entity: "recall",
          entityId: id,
          diff,
        })

        return updated
      })

      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary", "sales", "line"],
)
