import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { audienceSchema, isAudienceReady, segmentCounts } from "@/lib/campaign"
import {
  isPatientAudienceReady,
  patientAudienceSchema,
  patientSegmentCounts,
} from "@/lib/campaign-patients"
import { MARKETING_ROLES } from "@/lib/marketing"

const bodySchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("bank"), audience: audienceSchema }),
  z.object({ source: z.literal("patients"), patientAudience: patientAudienceSchema }),
])

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "صافی نامعتبر است")
    }

    const data = parsed.data
    if (data.source === "bank") {
      const audience = data.audience
      if (!isAudienceReady(audience)) {
        return jsonError(400, "منطقه را انتخاب کنید یا «همه‌ی مناطق» را بزنید")
      }
      const counts = await withTenant(session.tid, (tx) => segmentCounts(tx, id, audience))
      return NextResponse.json(counts, {
        headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
      })
    }

    const patientAudience = data.patientAudience
    if (!isPatientAudienceReady(patientAudience)) {
      return jsonError(400, "حداقل یک صافی بیمار مشخص کنید")
    }
    const counts = await withTenant(session.tid, (tx) =>
      patientSegmentCounts(tx, id, patientAudience),
    )
    return NextResponse.json(counts, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)
