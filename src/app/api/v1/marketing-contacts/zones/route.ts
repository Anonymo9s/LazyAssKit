// بانک مخاطبان — بخش‌ها و مناطق (v1.49). خوراک شبکهٔ انتخاب و پاپ‌آورِ `hover`.
//
// هیچ ردیفِ شخصی برنمی‌گردد، فقط شمار. صفحهٔ انتخاب مخاطب نباید فهرست موبایل
// به مرورگر بریزد.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { segmentFacets, zoneSummaries } from "@/lib/campaign"

const querySchema = z.object({
  gender: z.enum(["male", "female"]).optional(),
  ageBand: z.string().trim().max(32).optional(),
})

export const GET = withAuth(async (request, { session }) => {
  const url = new URL(request.url)
  const parsed = querySchema.safeParse({
    gender: url.searchParams.get("gender") ?? undefined,
    ageBand: url.searchParams.get("ageBand") ?? undefined,
  })
  if (!parsed.success) return jsonError(400, "صافی نامعتبر است")

  const result = await withTenant(session.tid, async (tx) => ({
    // بازه‌های سنی از خودِ داده می‌آیند، نه از فهرستی در کد: فایل تازه با
    // بازهٔ تازه باید بدون استقرار در منو بیاید
    facets: await segmentFacets(tx),
    zones: await zoneSummaries(tx, parsed.data),
  }))

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management", "sales"])
