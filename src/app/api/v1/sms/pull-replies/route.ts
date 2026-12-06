// کشیدن پاسخ‌های پیامکی و تطبیقشان با کد `CTA` کمپین (v1.49).
//
// **زمان‌بند، نه محاسبهٔ هنگام خواندن.** مجله عمداً گذارِ
// `scheduled → published` را هنگام خواندن حساب می‌کند و `cron` ندارد؛ اینجا
// همان ترفند جواب نمی‌داد چون کشیدنِ پاسخ‌ها یک **اثرِ جانبی** است و
// آویزان‌کردنش به «هر کس صفحه را باز کرد» یعنی در هفتهٔ خلوت پاسخ‌ها انبار
// می‌شوند و دو بازکردنِ هم‌زمان با هم مسابقه می‌دهند. زمان‌بند از قبل هست:
// دامنهٔ توکنِ `sms_cron` (`v1.41`) دقیقاً برای همین ساخته شده بود، پس این
// مسیر هم به همان فهرست اضافه می‌شود و زیرساخت تازه‌ای لازم ندارد.
//
// کشیدنِ دوباره بی‌ضرر است: `receive/archive` مصرف‌کننده نیست و
// `sms_inbound_tenant_dedup` تکراری‌ها را رد می‌کند.
import { and, eq, isNull, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { fetchInboundSms, inboundDedupKey, matchesCtaCode } from "@/lib/sms"

const inbound = schema.smsInbound
const campaigns = schema.campaigns

/** چند صفحهٔ صد‌تایی در هر فراخوان — کافی برای یک ساعت، کوتاه برای یک درخواست */
const PAGES = 5

export const POST = withAuth(async (_request, { session }) => {
  const pages: Awaited<ReturnType<typeof fetchInboundSms>>[] = []
  for (let page = 1; page <= PAGES; page++) {
    const batch = await fetchInboundSms(100, page)
    if (batch === null) {
      // صفحهٔ اول که نیاید یعنی سرویس‌دهنده در دسترس نیست؛ صفحهٔ میانی که
      // نیاید، همان‌قدر که آمده کافی است — دفعهٔ بعد ادامه‌اش می‌آید
      if (page === 1) return jsonError(502, "پاسخ‌ها از سرویس‌دهنده خوانده نشد")
      break
    }
    pages.push(batch)
    if (batch.length < 100) break
  }
  const messages = pages.flat().filter((m): m is NonNullable<typeof m> => m !== null)

  const result = await withTenant(session.tid, async (tx) => {
    let pulled = 0
    for (const message of messages) {
      if (!message.fromPhone) continue
      const inserted = await tx
        .insert(inbound)
        .values({
          tenantId: session.tid,
          lineNumber: message.lineNumber,
          fromPhone: message.fromPhone,
          body: message.body,
          receivedAt: message.receivedAt,
          dedupKey: inboundDedupKey(message.fromPhone, message.receivedAt, message.body),
        })
        .onConflictDoNothing({ target: [inbound.tenantId, inbound.dedupKey] })
        .returning({ id: inbound.id })
      pulled += inserted.length
    }

    // تطبیق فقط روی نخورده‌ها — پس می‌شود بعد از افزودنِ دیرهنگامِ یک کد،
    // دوباره اجرا کرد و کدهای تازه به پاسخ‌های قدیمی بخورند
    const codes = await tx
      .select({ id: campaigns.id, ctaCode: campaigns.ctaCode })
      .from(campaigns)
      .where(and(eq(campaigns.active, true), sql`${campaigns.ctaCode} is not null`))

    let matched = 0
    if (codes.length) {
      const unmatched = await tx
        .select({ id: inbound.id, body: inbound.body })
        .from(inbound)
        .where(isNull(inbound.matchedCampaignId))
        .limit(2000)
      for (const row of unmatched) {
        const hit = codes.find((c) => matchesCtaCode(row.body, c.ctaCode as string))
        if (!hit) continue
        await tx
          .update(inbound)
          .set({ matchedCampaignId: hit.id, updatedAt: new Date() })
          .where(eq(inbound.id, row.id))
        matched++
      }
    }
    // ردِ ممیزی (فاز ۵): کشیدن دادهٔ بیرونی به جدول و تطبیق با کمپین نوشتن است.
    // فقط شمارش‌ها — متن و شمارهٔ فرستنده‌ها در دفتر نمی‌نشیند
    if (pulled || matched)
      await logAudit(tx, session, {
        action: "pull",
        entity: "sms_inbound",
        diff: { pulled, matched, scanned: messages.length },
      })
    return { pulled, matched, scanned: messages.length }
  })

  return NextResponse.json(result)
}, ["management", "sales"], false, ["sms_cron"])
