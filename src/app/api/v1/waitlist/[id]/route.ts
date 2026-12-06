import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { waitlistOfferSchema, waitlistPatchSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"

const waitlist = schema.waitlistEntries
const patients = schema.patients

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  const raw = await request.json().catch(() => null)
  const isOffer = raw && typeof raw === "object" && "startsAt" in raw
  const offer = isOffer ? waitlistOfferSchema.safeParse(raw) : null
  const patch = !isOffer ? waitlistPatchSchema.safeParse(raw) : null
  if (isOffer && !offer?.success) return jsonError(400, offer?.error.issues[0]?.message ?? "ورودی نامعتبر است")
  if (!isOffer && !patch?.success) return jsonError(400, patch?.error.issues[0]?.message ?? "ورودی نامعتبر است")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [before] = await tx
        .select()
        .from(waitlist)
        .where(eq(waitlist.id, id))
        .limit(1)
        .for("update")
      if (!before) throw new HttpError(404, "ردیف صف پیدا نشد")
      if (before.status === "accepted" || before.status === "canceled") {
        throw new HttpError(409, "این ردیف دیگر قابل ویرایش نیست")
      }

      if (!isOffer && patch!.data!.patientId) {
        const [patient] = await tx
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.id, patch!.data!.patientId), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
        if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
      }

      const next = isOffer
        ? {
            providerId: offer!.data!.providerId,
            offeredStartsAt: new Date(offer!.data!.startsAt),
            offeredEndsAt: new Date(offer!.data!.endsAt),
            note: offer!.data!.note?.trim() ?? before.note,
            status: "offered" as const,
          }
        : {
            ...(patch!.data!.status ? { status: patch!.data!.status } : {}),
            ...(patch!.data!.note !== undefined ? { note: patch!.data!.note } : {}),
            ...(patch!.data!.patientId !== undefined ? { patientId: patch!.data!.patientId } : {}),
          }

      const [updated] = await tx
        .update(waitlist)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(waitlist.id, id))
        .returning()
      await logAudit(tx, session, {
        action: "update",
        entity: "waitlist_entry",
        entityId: id,
        diff: { before: { status: before.status, patientId: before.patientId }, after: next },
      })
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])