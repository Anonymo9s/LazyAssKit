// Vishnu Keeper کار تحلیل را می‌گیرد (MCP). پیامک نمی‌فرستد.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { claimSmsAnalysisJob } from "@/lib/sms-analysis"

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const job = await withTenant(session.tid, (tx) => claimSmsAnalysisJob(tx, session, id))
      return NextResponse.json({ job })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management"],
)
