// دفتر اقدام‌های پیگیری فقط افزودنی است؛ PATCH و DELETE ندارد.
import { and, desc, eq } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isClosedRecallState, stateAfterContactOutcome } from "@/lib/recall"
import { recallEventCreateSchema } from "@/lib/schemas"
import { canAssignRecallTo, ownerScope, ownerWriteScope } from "@/lib/scope"

const recalls = schema.recalls
const events = schema.recallEvents
const patients = schema.patients
const users = schema.users
const eventCreators = alias(users, "recall_event_creator")
const eventAssignees = alias(users, "recall_event_assignee")
const roles = ["management", "secretary", "sales", "line"] as const

export const GET = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: events.id,
        kind: events.kind,
        outcome: events.outcome,
        note: events.note,
        nextContactAt: events.nextContactAt,
        assigneeId: events.assigneeId,
        assigneeName: eventAssignees.name,
        createdBy: events.createdBy,
        createdByName: eventCreators.name,
        createdAt: events.createdAt,
      })
      .from(events)
      .innerJoin(recalls, eq(recalls.id, events.recallId))
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .leftJoin(eventCreators, eq(eventCreators.id, events.createdBy))
      .leftJoin(eventAssignees, eq(eventAssignees.id, events.assigneeId))
      .where(and(eq(events.recallId, id), ownerScope(session, patients.originLineId)))
      .orderBy(desc(events.createdAt), desc(events.id)),
  )
  return NextResponse.json(rows)
}, [...roles])

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = recallEventCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [current] = await tx
        .select({
          state: recalls.state,
          assigneeId: recalls.assigneeId,
          originLineId: patients.originLineId,
        })
        .from(recalls)
        .innerJoin(patients, eq(patients.id, recalls.patientId))
        .where(and(eq(recalls.id, id), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
        .for("update", { of: recalls })
      if (!current) throw new HttpError(404, "پیگیری پیدا نشد")
      if (isClosedRecallState(current.state)) throw new HttpError(409, "این پیگیری بسته شده است")

      let nextContactAt: Date | null = null
      // تماس‌گیرنده همان کاربرِ ثبت‌کننده است (۲۰۲۶-۰۹-۳۰)؛ بدنه می‌تواند نفرستد
      const assigneeId = body.kind === "call" ? (body.assigneeId ?? session.uid ?? undefined) : undefined
      if (body.kind === "call") {
        if (!body.outcome || !assigneeId) throw new HttpError(400, "جزئیات تماس ناقص است")
        if (body.nextContactAt) {
          nextContactAt = new Date(body.nextContactAt)
          if (nextContactAt.getTime() <= Date.now()) {
            throw new HttpError(400, "زمان تماس بعدی باید در آینده باشد")
          }
        }

        const [target] = await tx
          .select({
            id: users.id,
            role: users.role,
            lineId: users.lineId,
            active: users.active,
          })
          .from(users)
          .where(eq(users.id, assigneeId))
          .limit(1)
        if (!target || !canAssignRecallTo(session, current.originLineId, target)) {
          throw new HttpError(400, "مسئول پیگیری برای این پرونده مجاز نیست")
        }
      }

      const [inserted] = await tx
        .insert(events)
        .values({
          tenantId: session.tid,
          recallId: id,
          kind: body.kind,
          outcome: body.outcome ?? null,
          note: body.note,
          nextContactAt,
          assigneeId: assigneeId ?? null,
          createdBy: session.uid,
        })
        .returning()

      const nextState =
        body.kind === "call" && body.outcome
          ? stateAfterContactOutcome(body.outcome)
          : current.state === "snoozed"
            ? "open"
            : current.state
      if (body.kind === "call" || nextState !== current.state) {
        await tx
          .update(recalls)
          .set({
            state: nextState,
            dueDate: nextContactAt ?? undefined,
            assigneeId: body.kind === "call" ? assigneeId : undefined,
            updatedAt: new Date(),
          })
          .where(eq(recalls.id, id))
      }
      await logAudit(tx, session, {
        action: "create",
        entity: "recall_event",
        entityId: inserted.id,
        diff: {
          recallId: id,
          kind: inserted.kind,
          outcome: inserted.outcome,
          nextContactAt: inserted.nextContactAt?.toISOString() ?? null,
          assigneeId:
            body.kind === "call" && current.assigneeId !== inserted.assigneeId
              ? { from: current.assigneeId, to: inserted.assigneeId }
              : undefined,
          state: nextState !== current.state ? { from: current.state, to: nextState } : undefined,
        },
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, [...roles])
