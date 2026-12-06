import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { listOpenLots } from "@/lib/stock-lots"

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const rows = await withTenant(session.tid, async (tx) => {
      const [item] = await tx
        .select({ id: schema.consumableItems.id })
        .from(schema.consumableItems)
        .where(eq(schema.consumableItems.id, id))
        .limit(1)
      if (!item) return null
      return listOpenLots(tx, session.tid, id)
    })
    if (rows === null) return jsonError(404, "قلم مصرفی پیدا نشد")
    return NextResponse.json(rows)
  },
  ["management", "secretary", "line"],
)