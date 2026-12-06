// فهرست کارهای باز تحلیل کمپین برای هاب `/baryon` و ابزار MCP.
import { NextResponse } from "next/server"

import { withTenant } from "@/db"
import { withAuth } from "@/lib/api-utils"
import { listOpenSmsAnalysisJobs } from "@/lib/sms-analysis"

export const GET = withAuth(
  async (_request, { session }) => {
    const rows = await withTenant(session.tid, (tx) => listOpenSmsAnalysisJobs(tx))
    return NextResponse.json(
      { jobs: rows },
      { headers: { "Cache-Control": "no-store, private", Vary: "Cookie, Authorization" } },
    )
  },
  ["management"],
)
