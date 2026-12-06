// هزینهٔ پیامک به تفکیک ماه شمسی (v1.50 — خواستهٔ مالک ۲۰۲۶-۰۸-۲۵).
//
// جدول تازه‌ای لازم نبود: `sms_outbox` از قبل هر پیامکِ **واقعاً رفته** را با
// متن و خط و زمان نگه می‌دارد، و متن همان چیزی است که ارسال شد (سند، نه
// بازسازی). شمار قطعه از `smsSegments` می‌آید و قیمت هر قطعه از
// `tenants.config.sms.part_price`.
//
// ⚠️ قیمتِ واردنشده **صفر نیست، نامعلوم است.** ردیف‌هایی که خطشان قیمت ندارد
// جدا شمرده می‌شوند (`unpricedParts`) تا کسی جمعِ ناقص را «هزینهٔ ماه» نخواند.
// خالی‌بودنِ `line_number` هم معنی دارد: ردیف پیش از `v1.49` که خطش ثبت نشده.
import { and, eq, gte, isNotNull, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { MARKETING_ROLES } from "@/lib/marketing"
import { jalaliPeriodOf, periodWindow } from "@/lib/settlement"
import { lineRolesOf, smsSegments } from "@/lib/sms"

const outbox = schema.smsOutbox
const tenants = schema.tenants

/** `YYYY-MM` شمسی، مثل دورهٔ تسویه */
const periodParam = z
  .string()
  .regex(/^\d{4}-\d{2}$/, { error: "دوره باید به شکل YYYY-MM شمسی باشد" })

type Bucket = { line: string; kind: string; messages: number; parts: number; cost: number | null }

export const GET = withAuth(async (request, { session }) => {
  const raw = new URL(request.url).searchParams.get("period")
  // پیش‌فرض: ماه شمسی جاری — همان قاعدهٔ گزارش‌های دیگر
  const parsed = periodParam.safeParse(raw ?? jalaliPeriodOf(new Date()))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "دوره نامعتبر است")
  const period = parsed.data

  const range = periodWindow(period)
  if (!range) return jsonError(400, "دوره نامعتبر است")

  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    const { partPrice, serviceLine, marketingLine } = lineRolesOf(tenant?.config)

    // فقط ردیف‌های `sent` — صف‌شده و شکست‌خورده پولی خرج نکرده‌اند
    const rows = await tx
      .select({
        kind: outbox.kind,
        body: outbox.body,
        lineNumber: outbox.lineNumber,
        campaignId: outbox.campaignId,
      })
      .from(outbox)
      .where(
        and(
          eq(outbox.status, "sent"),
          isNotNull(outbox.sentAt),
          gte(outbox.sentAt, range.from),
          lt(outbox.sentAt, range.to),
        ),
      )

    const buckets = new Map<string, Bucket>()
    let totalParts = 0
    let unpricedParts = 0
    let totalCost = 0
    const perCampaign = new Map<string, { parts: number; cost: number | null; messages: number }>()

    for (const row of rows) {
      const line = row.lineNumber ?? "?"
      const parts = smsSegments(row.body)
      const price = partPrice[line]
      const cost = price === undefined ? null : parts * price

      totalParts += parts
      if (cost === null) unpricedParts += parts
      else totalCost += cost

      const key = `${line}|${row.kind}`
      const bucket = buckets.get(key) ?? { line, kind: row.kind, messages: 0, parts: 0, cost: 0 }
      bucket.messages++
      bucket.parts += parts
      bucket.cost = cost === null ? null : (bucket.cost ?? 0) + cost
      buckets.set(key, bucket)

      if (row.campaignId) {
        const c = perCampaign.get(row.campaignId) ?? { parts: 0, cost: 0, messages: 0 }
        c.messages++
        c.parts += parts
        c.cost = cost === null ? null : (c.cost ?? 0) + cost
        perCampaign.set(row.campaignId, c)
      }
    }

    return {
      period,
      messages: rows.length,
      parts: totalParts,
      // ریال، مثل هر پول دیگری در سامانه
      cost: totalCost,
      /** قطعه‌هایی که قیمت خطشان وارد نشده — `cost` این‌ها را **ندارد** */
      unpricedParts,
      byLine: [...buckets.values()].sort((a, b) => b.parts - a.parts),
      byCampaign: [...perCampaign.entries()].map(([campaignId, v]) => ({ campaignId, ...v })),
      lines: { serviceLine, marketingLine, partPrice },
    }
  })

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, [...MARKETING_ROLES])
