// کمپین‌های بازاریابی. هزینه ریالِ کامل است و مبنای `CAC` و `ROI` می‌شود.
import { and, count, desc, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { campaignChannel } from "@/db/schema"
import { HttpError, jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { MARKETING_ROLES } from "@/lib/marketing"
import { campaignCreateSchema } from "@/lib/schemas"
import { isUniqueViolation } from "@/lib/patient-code"

const campaigns = schema.campaigns
const leads = schema.leads

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { page, pageSize, offset } = parsePaging(params)

  const channel = params.get("channel")
  if (channel && !(campaignChannel.enumValues as readonly string[]).includes(channel)) {
    return jsonError(400, "کانال نامعتبر است")
  }
  const activeParam = params.get("active")
  const where = and(
    channel ? eq(campaigns.channel, channel as (typeof campaignChannel.enumValues)[number]) : undefined,
    activeParam === "1" ? eq(campaigns.active, true) : activeParam === "0" ? eq(campaigns.active, false) : undefined,
  )

  // شمار سرنخ و تبدیل هر کمپین، در همان کوئری — بدون آن رابط باید برای هر کارت
  // یک درخواست جدا بزند
  const leadCount = sql<string>`(select count(*) from ${leads} l where l.campaign_id = ${campaigns.id})`
  const wonCount = sql<string>`(select count(*) from ${leads} l where l.campaign_id = ${campaigns.id} and l.status = 'won')`

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select({
        id: campaigns.id,
        name: campaigns.name,
        channel: campaigns.channel,
        startsAt: campaigns.startsAt,
        endsAt: campaigns.endsAt,
        cost: campaigns.cost,
        audienceSize: campaigns.audienceSize,
        note: campaigns.note,
        // کنسول کمپین (v1.50) کد را کنار نام نشان می‌دهد تا اپراتور بداند
        // پاسخ‌ها با چه عددی به این کمپین می‌خورند
        ctaCode: campaigns.ctaCode,
        active: campaigns.active,
        createdAt: campaigns.createdAt,
        leadCount,
        wonCount,
      })
      .from(campaigns)
      .where(where)
      .orderBy(desc(campaigns.startsAt), campaigns.id)
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx.select({ n: count() }).from(campaigns).where(where)
    return {
      rows: rows.map((r) => ({ ...r, leadCount: Number(r.leadCount), wonCount: Number(r.wonCount) })),
      total: totals?.n ?? 0,
      page,
      pageSize,
    }
  })
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, [...MARKETING_ROLES])

export const POST = withAuth(async (request, { session }) => {
  const parsed = campaignCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [inserted] = await tx
        .insert(campaigns)
        .values({
          tenantId: session.tid,
          name: body.name,
          channel: body.channel,
          startsAt: new Date(body.startsAt),
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
          cost: body.cost ?? 0,
          audienceSize: body.audienceSize ?? null,
          note: body.note ?? null,
          ctaCode: body.ctaCode ?? null,
          active: body.active ?? true,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "campaign",
        entityId: inserted.id,
        diff: body,
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    // `campaigns_tenant_name` یکتاست — دو کمپین هم‌نام، گزارش را دوپهلو می‌کند.
    // `isUniqueViolation` نه `pgCode` خام: drizzle خطای درایور را در `cause`
    // می‌پیچد، پس چکِ تک‌لایه هیچ‌وقت نمی‌گرفت و کاربر `500` می‌دید
    if (isUniqueViolation(error)) return jsonError(409, "کمپینی با همین نام هست")
    throw error
  }
}, [...MARKETING_ROLES])
