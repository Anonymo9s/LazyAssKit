// صف تحلیل کمپین — دکمهٔ Vision کار pending می‌سازد (idempotent). پیامک نمی‌فرستد.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { enqueueSmsAnalysisJob, SMS_ANALYSIS_PROMPT_MAX } from "@/lib/sms-analysis"

const bodySchema = z.object({
  prompt: z.string().trim().min(1).max(SMS_ANALYSIS_PROMPT_MAX),
})

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

    try {
      const result = await withTenant(session.tid, (tx) =>
        enqueueSmsAnalysisJob(tx, session, { campaignId: id, prompt: parsed.data.prompt }),
      )
      return NextResponse.json(
        { job: result.job, created: result.created },
        { status: result.created ? 201 : 200 },
      )
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management"],
)
