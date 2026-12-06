// خروجی اکسل پاسخ‌های فیلترشده — همان صافی‌های GET /sms/inbound.
import { and, desc, eq, gte, isNotNull, isNull, lt } from "drizzle-orm"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalali, formatTehranTime, tehranMidnight } from "@/lib/date"
import { toLatinDigits } from "@/lib/digits"
import { MARKETING_ROLES } from "@/lib/marketing"
import { sessionRequests } from "@/lib/rate-limit"
import { maskPhoneLast4 } from "@/lib/phone-mask"
import { makeXlsx, XLSX_MIME, XlsxError } from "@/lib/xlsx"

export const runtime = "nodejs"

const inbound = schema.smsInbound
const campaigns = schema.campaigns
const running = new Set<string>()

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "تاریخ باید YYYY-MM-DD باشد" })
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
})

export const GET = withAuth(async (request, { session }) => {
  const url = new URL(request.url)
  const parsed = querySchema.safeParse({
    matched: url.searchParams.get("matched") ?? undefined,
    campaignId: url.searchParams.get("campaignId") ?? undefined,
    ctaCode: url.searchParams.get("ctaCode") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  })
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "صافی نامعتبر است")

  const { matched, campaignId, ctaCode, from, to } = parsed.data
  if (from && to && from > to) return jsonError(400, "تاریخ پایان نباید قبل از شروع باشد")

  if (sessionRequests.hit(`sms-inbound-export:${session.uid ?? session.tid}`, 5, 60_000) || running.has(session.tid)) {
    const response = jsonError(429, "خروجی دیگری در حال آماده‌شدن است؛ کمی بعد تلاش کنید")
    response.headers.set("Retry-After", "60")
    return response
  }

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

  running.add(session.tid)
  try {
    const file = await withTenant(session.tid, async (tx) => {
      const rows = await tx
        .select({
          fromPhone: inbound.fromPhone,
          body: inbound.body,
          receivedAt: inbound.receivedAt,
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
        .limit(5_000)

      const headers = ["تاریخ", "ساعت", "شماره", "متن", "کمپین", "کد CTA", "سرنخ"]
      const data = rows.map((r) => [
        formatJalali(r.receivedAt),
        formatTehranTime(r.receivedAt),
        maskPhoneLast4(r.fromPhone),
        r.body,
        r.campaignName ?? "",
        r.ctaCode ?? "",
        r.leadId ? "بله" : "خیر",
      ])
      const buffer = await makeXlsx("پاسخ‌های پیامک", headers, data)
      await logAudit(tx, session, {
        action: "export",
        entity: "sms_inbound",
        diff: {
          format: "xlsx",
          count: rows.length,
          from: from ?? null,
          to: to ?? null,
          campaignId: campaignId ?? null,
          ctaCode: cta ?? null,
          matched,
        },
      })
      return buffer
    })

    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": XLSX_MIME,
        "Content-Disposition": 'attachment; filename="vishnu-sms-replies.xlsx"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
      },
    })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    if (error instanceof XlsxError) return jsonError(413, error.message)
    return jsonError(500, "ساخت خروجی انجام نشد؛ فیلتر را تنگ‌تر کنید")
  } finally {
    running.delete(session.tid)
  }
}, [...MARKETING_ROLES])
