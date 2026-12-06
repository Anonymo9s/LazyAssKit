// وضعیت تحلیل Keeper برای یک کمپین — کارِ باز + آخرین متن ذخیره‌شده.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { latestSmsAnalysisForCampaign } from "@/lib/sms-analysis"
import { MARKETING_ROLES } from "@/lib/marketing"

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const data = await withTenant(session.tid, (tx) => latestSmsAnalysisForCampaign(tx, id))
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
      })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  [...MARKETING_ROLES],
)
