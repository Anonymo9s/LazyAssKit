import { desc } from "drizzle-orm"
import { NextResponse } from "next/server"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { MARKETING_ROLES } from "@/lib/marketing"
import { createMarketingSegmentSchema } from "@/lib/marketing-segments"

const segments = schema.marketingSegments

export const GET = withAuth(async (_request, { session }) => {
  const rows = await withTenant(session.tid, async (tx) =>
    tx
      .select({
        id: segments.id,
        name: segments.name,
        source: segments.source,
        filters: segments.filters,
        createdAt: segments.createdAt,
        updatedAt: segments.updatedAt,
      })
      .from(segments)
      .orderBy(desc(segments.updatedAt)),
  )
  return NextResponse.json(
    { rows },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
}, [...MARKETING_ROLES])

export const POST = withAuth(async (request, { session }) => {
  const parsed = createMarketingSegmentSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const input = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [created] = await tx
        .insert(segments)
        .values({
          tenantId: session.tid,
          name: input.name,
          source: input.source,
          filters: input.filters,
          createdBy: session.uid,
        })
        .returning({
          id: segments.id,
          name: segments.name,
          source: segments.source,
          filters: segments.filters,
          createdAt: segments.createdAt,
          updatedAt: segments.updatedAt,
        })
      await logAudit(tx, session, {
        action: "create",
        entity: "marketing_segment",
        entityId: created.id,
        diff: { name: created.name, source: created.source },
      })
      return created
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    const msg = error instanceof Error ? error.message : ""
    if (msg.includes("marketing_segments_tenant_name") || msg.includes("unique")) {
      return jsonError(409, "بخشی با این نام از قبل هست")
    }
    throw error
  }
}, [...MARKETING_ROLES])
