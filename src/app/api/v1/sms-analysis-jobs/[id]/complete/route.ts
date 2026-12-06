// Vishnu Keeper متن تحلیل را می‌نویسد و کار را می‌بندد. پیامک نمی‌فرستد.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { completeSmsAnalysisJob, SMS_ANALYSIS_TEXT_MAX } from "@/lib/sms-analysis"

const bodySchema = z.object({
  analysisText: z.string().trim().min(1).max(SMS_ANALYSIS_TEXT_MAX),
})

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

    try {
      const job = await withTenant(session.tid, (tx) =>
        completeSmsAnalysisJob(tx, session, id, parsed.data.analysisText),
      )
      return NextResponse.json({ job })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management"],
)
