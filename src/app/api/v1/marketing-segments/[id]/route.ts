import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { MARKETING_ROLES } from "@/lib/marketing"
import { patchMarketingSegmentSchema } from "@/lib/marketing-segments"

const segments = schema.marketingSegments

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = patchMarketingSegmentSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    if (Object.keys(parsed.data).length === 0) return jsonError(400, "چیزی برای ویرایش نیست")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [updated] = await tx
          .update(segments)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(segments.id, id))
          .returning({
            id: segments.id,
            name: segments.name,
            source: segments.source,
            filters: segments.filters,
            createdAt: segments.createdAt,
            updatedAt: segments.updatedAt,
          })
        if (!updated) return null
        await logAudit(tx, session, {
          action: "update",
          entity: "marketing_segment",
          entityId: id,
          diff: parsed.data,
        })
        return updated
      })
      if (!row) return jsonError(404, "بخش پیدا نشد")
      return NextResponse.json(row)
    } catch (error) {
      const msg = error instanceof Error ? error.message : ""
      if (msg.includes("marketing_segments_tenant_name") || msg.includes("unique")) {
        return jsonError(409, "بخشی با این نام از قبل هست")
      }
      throw error
    }
  },
  [...MARKETING_ROLES],
)

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const ok = await withTenant(session.tid, async (tx) => {
      const deleted = await tx.delete(segments).where(eq(segments.id, id)).returning({ id: segments.id })
      if (!deleted[0]) return false
      await logAudit(tx, session, {
        action: "delete",
        entity: "marketing_segment",
        entityId: id,
        diff: {},
      })
      return true
    })
    if (!ok) return jsonError(404, "بخش پیدا نشد")
    return new NextResponse(null, { status: 204 })
  },
  [...MARKETING_ROLES],
)
