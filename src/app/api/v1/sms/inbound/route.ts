// پاسخ‌های پیامکی دریافتی (v1.49+) — فیلتر کمپین / CTA / تاریخ / تطبیق.
import { and, desc, eq, gte, isNotNull, isNull, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { tehranMidnight } from "@/lib/date"
import { toLatinDigits } from "@/lib/digits"
import { MARKETING_ROLES } from "@/lib/marketing"

const inbound = schema.smsInbound
const campaigns = schema.campaigns

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "تاریخ باید YYYY-MM-DD باشد" })

const querySchema = z.object({
  matched: z.enum(["true", "false", "all"]).default("all"),
  campaignId: z.uuid().optional(),
  ctaCode: z
    .string()
    .trim()
    .transform(toLatinDigits)
    .refine((v) => v === "" || /^\d{1,4}$/.test(v), { error: "کد CTA نامعتبر است" })
    .optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
})

export const GET = withAuth(async (request, { session }) => {
  const url = new URL(request.url)
  const parsed = querySchema.safeParse({
    matched: url.searchParams.get("matched") ?? undefined,
    campaignId: url.searchParams.get("campaignId") ?? undefined,
    ctaCode: url.searchParams.get("ctaCode") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  })
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "صافی نامعتبر است")

  const { matched, campaignId, ctaCode, from, to, limit = 200 } = parsed.data
  if (from && to && from > to) return jsonError(400, "تاریخ پایان نباید قبل از شروع باشد")

  const matchFilter =
    matched === "true"
      ? isNotNull(inbound.matchedCampaignId)
      : matched === "false"
        ? isNull(inbound.matchedCampaignId)
        : undefined

  const fromAt = from ? tehranMidnight(from) : undefined
  const toAt = to
    ? (() => {
        const d = tehranMidnight(to)
        d.setUTCDate(d.getUTCDate() + 1)
        return d
      })()
    : undefined

  const cta = ctaCode?.trim() || undefined

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: inbound.id,
        fromPhone: inbound.fromPhone,
        body: inbound.body,
        receivedAt: inbound.receivedAt,
        lineNumber: inbound.lineNumber,
        campaignId: inbound.matchedCampaignId,
        campaignName: campaigns.name,
        ctaCode: campaigns.ctaCode,
        leadId: inbound.leadId,
      })
      .from(inbound)
      .leftJoin(campaigns, eq(campaigns.id, inbound.matchedCampaignId))
      .where(
        and(
          matchFilter,
          campaignId ? eq(inbound.matchedCampaignId, campaignId) : undefined,
          cta ? eq(campaigns.ctaCode, cta) : undefined,
          fromAt ? gte(inbound.receivedAt, fromAt) : undefined,
          toAt ? lt(inbound.receivedAt, toAt) : undefined,
        ),
      )
      .orderBy(desc(inbound.receivedAt))
      .limit(limit),
  )

  return NextResponse.json(rows, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, [...MARKETING_ROLES])
