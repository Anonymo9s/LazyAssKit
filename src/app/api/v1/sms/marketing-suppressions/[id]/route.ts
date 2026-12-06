import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { MARKETING_ROLES } from "@/lib/marketing"

const suppressions = schema.smsMarketingSuppressions

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const ok = await withTenant(session.tid, async (tx) => {
      const deleted = await tx
        .delete(suppressions)
        .where(eq(suppressions.id, id))
        .returning({ id: suppressions.id })
      if (!deleted[0]) return false
      await logAudit(tx, session, {
        action: "delete",
        entity: "sms_marketing_suppression",
        entityId: id,
        diff: {},
      })
      return true
    })
    if (!ok) return jsonError(404, "یافت نشد")
    return new NextResponse(null, { status: 204 })
  },
  [...MARKETING_ROLES],
)
