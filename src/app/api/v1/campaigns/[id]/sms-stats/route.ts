// آمار پیامکِ یک کمپین (v1.49) — کارتِ کمپین و نوار پیشرفتِ کنسول.
import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { MARKETING_ROLES } from "@/lib/marketing"

const outbox = schema.smsOutbox
const inbound = schema.smsInbound

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const stats = await withTenant(session.tid, async (tx) => {
      const [row] = await tx
        .select({
          queued: sql<string>`count(*) filter (where ${outbox.status} = 'queued')::text`,
          sending: sql<string>`count(*) filter (where ${outbox.status} = 'sending')::text`,
          sent: sql<string>`count(*) filter (where ${outbox.status} = 'sent')::text`,
          failed: sql<string>`count(*) filter (where ${outbox.status} = 'failed')::text`,
          lastSentAt: sql<Date | null>`max(${outbox.sentAt})`,
        })
        .from(outbox)
        .where(eq(outbox.campaignId, id))
      const [replies] = await tx
        .select({
          total: sql<string>`count(*)::text`,
          converted: sql<string>`count(*) filter (where ${inbound.leadId} is not null)::text`,
        })
        .from(inbound)
        .where(eq(inbound.matchedCampaignId, id))
      return {
        queued: Number(row?.queued ?? 0),
        sending: Number(row?.sending ?? 0),
        sent: Number(row?.sent ?? 0),
        failed: Number(row?.failed ?? 0),
        lastSentAt: row?.lastSentAt ?? null,
        replies: Number(replies?.total ?? 0),
        repliesConverted: Number(replies?.converted ?? 0),
      }
    })

    return NextResponse.json(stats, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)
