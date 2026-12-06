// CONTRACTS §3 — `GET /reports/occupancy` (scope=reports_ro، ممکن‌شده با جدول نوبت فاز ۴)
import { and, count, eq, gte, inArray, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { OCCUPYING_STATUSES } from "@/lib/appointment"
import { csvResponse } from "@/lib/csv"
import { windowFromRequest } from "@/lib/report"
import { withToken } from "@/lib/token-auth"

const appts = schema.appointments
// اتاق‌ها حذف شدند (۲۰۲۶-۰۸-۰۹): «اشغال» حالا per-ارائه‌دهنده معنا دارد، نه per-فضا
const providers = schema.providers

export const GET = withToken(async (request, { token }) => {
  const window = windowFromRequest(request)
  if (!window.ok) return jsonError(400, window.error)

  // مبنا زمان **شروع** نوبت است، نه هم‌پوشانی: هر نوبت دقیقاً یک‌بار و در بازه‌ای
  // که شروع شده شمرده می‌شود. نوبت شب‌مانده روی بازه بعدی سرشکن نمی‌شود.
  const inWindow = and(gte(appts.startsAt, window.from), lt(appts.startsAt, window.to))
  // همان قاعدهٔ تداخل فاز ۴: لغوشده و غیبت جا را اشغال نمی‌کنند
  const occupying = inArray(appts.status, [...OCCUPYING_STATUSES])

  const result = await withTenant(token.tid, async (tx) => {
    const byProvider = await tx
      .select({
        providerId: appts.providerId,
        providerName: providers.name,
        appointments: count(),
        occupied: sql<string>`count(*) filter (where ${occupying})`,
        minutes: sql<string>`coalesce(sum(extract(epoch from (${appts.endsAt} - ${appts.startsAt})) / 60) filter (where ${occupying}), 0)`,
      })
      .from(appts)
      .leftJoin(providers, eq(providers.id, appts.providerId))
      .where(inWindow)
      .groupBy(appts.providerId, providers.name)
      .orderBy(providers.name)

    const byStatus = await tx
      .select({ status: appts.status, n: count() })
      .from(appts)
      .where(inWindow)
      .groupBy(appts.status)
    return { byProvider, byStatus }
  })

  const rows = result.byProvider.map((r) => ({
    // `null` یعنی نوبتِ بدون ارائه‌دهنده (هنوز تخصیص نیافته) — حذفش آمار را کم نشان می‌دهد
    provider_id: r.providerId,
    provider_name: r.providerName,
    appointments: r.appointments,
    occupied_appointments: Number(r.occupied ?? 0),
    occupied_minutes: Math.round(Number(r.minutes ?? 0)),
  }))
  const statuses = Object.fromEntries(appts.status.enumValues.map((s) => [s, 0]))
  for (const row of result.byStatus) statuses[row.status] = row.n

  // دو جدول در یک برگه (per-ارائه‌دهنده و per-وضعیت) با یک ردیف خالی بینشان
  if (new URL(request.url).searchParams.get("format") === "csv") {
    return csvResponse("occupancy.csv", [
      ["ارائه‌دهنده", "کل نوبت‌ها", "نوبت‌های اشغال", "دقیقه‌های اشغال"],
      ...rows.map((r) => [
        r.provider_name ?? "بدون ارائه‌دهنده",
        r.appointments,
        r.occupied_appointments,
        r.occupied_minutes,
      ]),
      [
        "جمع",
        result.byStatus.reduce((acc, r) => acc + r.n, 0),
        rows.reduce((acc, r) => acc + r.occupied_appointments, 0),
        rows.reduce((acc, r) => acc + r.occupied_minutes, 0),
      ],
      [],
      ["وضعیت", "تعداد"],
      ...Object.entries(statuses).map(([status, n]) => [status, n]),
    ])
  }

  return NextResponse.json({
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    total_appointments: result.byStatus.reduce((acc, r) => acc + r.n, 0),
    occupied_minutes: rows.reduce((acc, r) => acc + r.occupied_minutes, 0),
    by_status: statuses,
    by_provider: rows,
  })
}, "reports_ro")
