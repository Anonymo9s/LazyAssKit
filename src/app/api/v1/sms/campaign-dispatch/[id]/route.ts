import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { getDispatchRun } from "@/lib/sms-campaign-dispatch"
import { MARKETING_ROLES } from "@/lib/marketing"

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const run = await withTenant(session.tid, (tx) => getDispatchRun(tx, id))
    if (!run) return jsonError(404, "اجرای ارسال پیدا نشد")
    return NextResponse.json(run, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)
