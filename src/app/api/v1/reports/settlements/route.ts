// CONTRACTS §3 — `GET /reports/settlements?period=` (scope=reports_ro)
// عمداً محاسبهٔ زنده نمی‌کند: مسیر بیرونی فقط ردیف‌های ثبت‌شده را می‌خواند
// (محاسبهٔ دوره کار سنگینی است و مسیر داخلی `GET /settlements/:period` دارد).
import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { csvResponse } from "@/lib/csv"
import { jalaliPeriodOf, periodWindow } from "@/lib/settlement"
import { withToken } from "@/lib/token-auth"

const settlements = schema.settlements
const providers = schema.providers

export const GET = withToken(async (request, { token }) => {
  const params = new URL(request.url).searchParams
  const period = params.get("period") ?? jalaliPeriodOf(new Date())
  // دوره = ماه شمسی؛ `periodWindow` هم اعتبارسنجی می‌کند هم شکل را تثبیت
  if (!periodWindow(period)) return jsonError(400, "دوره نامعتبر است (YYYY-MM شمسی)")

  const rows = await withTenant(token.tid, (tx) =>
    tx
      .select({
        providerId: settlements.providerId,
        providerName: sql<string>`coalesce(${providers.name}, 'کلینیک')`,
        gross: settlements.gross,
        consumableCost: settlements.consumableCost,
        clinicShare: settlements.clinicShare,
        providerShare: settlements.providerShare,
        referralCommission: settlements.referralCommission,
        status: settlements.status,
      })
      .from(settlements)
      .leftJoin(providers, eq(providers.id, settlements.providerId))
      .where(eq(settlements.period, period))
      .orderBy(providers.name, settlements.providerId),
  )

  const items = rows.map((r) => ({
    provider_id: r.providerId,
    provider_name: r.providerName,
    gross: r.gross,
    consumable_cost: r.consumableCost,
    clinic_share: r.clinicShare,
    provider_share: r.providerShare,
    referral_commission: r.referralCommission,
    status: r.status,
  }))
  const sum = (key: "gross" | "consumable_cost" | "clinic_share" | "provider_share" | "referral_commission") =>
    items.reduce((acc, r) => acc + r[key], 0)

  // برگهٔ تسویه به شکل CSV — دورهٔ محاسبه‌نشده فقط سرستون دارد، نه ردیف جمعِ صفر
  // (همان تمایز «بسته نشده» از «واقعاً صفر» که JSON با `total: null` نگه می‌دارد)
  if (params.get("format") === "csv") {
    return csvResponse(`settlements-${period}.csv`, [
      ["ارائه‌دهنده", "ناخالص", "هزینه مصرفی", "سهم کلینیک", "سهم ارائه‌دهنده", "کمیسیون معرف", "وضعیت"],
      ...items.map((r) => [
        r.provider_name,
        r.gross,
        r.consumable_cost,
        r.clinic_share,
        r.provider_share,
        r.referral_commission,
        r.status,
      ]),
      ...(items.length
        ? [
            [
              "جمع",
              sum("gross"),
              sum("consumable_cost"),
              sum("clinic_share"),
              sum("provider_share"),
              sum("referral_commission"),
              "",
            ],
          ]
        : []),
    ])
  }

  return NextResponse.json({
    period,
    // دوره‌ای که هنوز محاسبه نشده ردیفی ندارد. `total` در آن حالت `null` است، نه صفر —
    // وگرنه «هنوز بسته نشده» از «درآمد واقعاً صفر بود» تفکیک‌ناپذیر می‌شد.
    computed: items.length > 0,
    closed: items.length > 0 && items.every((r) => r.status === "closed"),
    total: items.length
      ? {
          gross: sum("gross"),
          consumable_cost: sum("consumable_cost"),
          clinic_share: sum("clinic_share"),
          provider_share: sum("provider_share"),
          referral_commission: sum("referral_commission"),
        }
      : null,
    by_provider: items,
  })
}, "reports_ro")
