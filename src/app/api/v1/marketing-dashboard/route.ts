// داشبورد بازاریابی — «بیمار جدید از کجا آمد و به چه قیمتی».
//
// مبنای تبدیل به مشتری (خواستهٔ مالک ۲۰۲۶-۱۱-۱۴): **اولین نوبت** برای بیماری
// که از سرنخ آمده (`leads.converted_patient_id` → `appointments`)، نه لحظهٔ
// ساخت پرونده (`converted_at`). سرنخِ پرونده‌دارِ بدون نوبت هنوز مشتری نیست.
//
// بازگشت سرمایه فقط از **خدمتِ ثبت‌شده** (`service_records.performed_at`) —
// نوبت به‌تنهایی درآمد نیست.
//
// انتساب درآمد: `service_records` → `patients` → `leads.converted_patient_id` → `campaigns`.
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { fillDailySeries, tehranIsoDate, tehranMidnight } from "@/lib/date"
import { cacOf, MARKETING_ROLES, OPEN_LEAD_STATUS, roiOf } from "@/lib/marketing"

const leads = schema.leads
const campaigns = schema.campaigns
const records = schema.serviceRecords
const appointments = schema.appointments

const num = (v: string | number | null | undefined) => Number(v ?? 0)
const ALLOWED_DAYS = [7, 30, 90]

/** روزِ تهران به شکل `YYYY-MM-DD` — مبنای گروه‌بندی سری زمانی */
const tehranDay = (col: unknown) =>
  sql<string>`to_char((${col}) at time zone 'Asia/Tehran', 'YYYY-MM-DD')`

export const GET = withAuth(
  async (request, { session }) => {
    const raw = Number(new URL(request.url).searchParams.get("days") ?? 30)
    if (!ALLOWED_DAYS.includes(raw)) return jsonError(400, "بازه فقط ۷ یا ۳۰ یا ۹۰ روز است")

    // مرز نیمه‌شب تهران، مثل بقیهٔ هسته
    const to = tehranMidnight(tehranIsoDate(new Date()))
    to.setUTCDate(to.getUTCDate() + 1)
    const from = new Date(to.getTime() - raw * 86_400_000)
    const prevFrom = new Date(from.getTime() - raw * 86_400_000)

    const data = await withTenant(session.tid, async (tx) => {
      // اولین نوبت هر بیمار — لحظهٔ «نوبت داده شد» (`created_at`)، نه ساعت جلسه
      const firstAppt = tx
        .select({
          patientId: appointments.patientId,
          firstAt: sql<Date>`min(${appointments.createdAt})`.as("first_at"),
        })
        .from(appointments)
        .groupBy(appointments.patientId)
        .as("first_appt")

      /** سرنخِ پرونده‌دار که در بازهٔ `[a,b)` اولین نوبتش ثبت شده */
      const bookedIn = (a: Date, b: Date) => and(gte(firstAppt.firstAt, a), lt(firstAppt.firstAt, b))

      const counted = async (a: Date, b: Date) => {
        const [row] = await tx
          .select({ n: count() })
          .from(leads)
          .innerJoin(firstAppt, eq(firstAppt.patientId, leads.convertedPatientId))
          .where(bookedIn(a, b))
        return row?.n ?? 0
      }

      /**
       * `CAC` و هزینه از **کمپین‌های شروع‌شده در بازه**؛ صورتِ CAC تعداد همان
       * سرنخ‌های کمپینی است که **نوبت گرفته‌اند** (نه فقط پرونده ساخته‌اند).
       * `ROI` صورت جدا دارد: درآمد خدمتِ انجام‌شده برای همان جمعیت کمپین.
       */
      const startedIn = (a: Date, b: Date) =>
        and(gte(campaigns.startsAt, a), lt(campaigns.startsAt, b))
      const won = await counted(from, to)
      const prevWon = await counted(prevFrom, from)

      // صفِ کارِ منشی. بازه‌ای نیست: تماسِ سه‌هفته‌پیشِ نگرفته هنوز عقب‌مانده است
      const [openRow] = await tx
        .select({ n: count() })
        .from(leads)
        .where(inArray(leads.status, [...OPEN_LEAD_STATUS]))

      // سری روزانه — هر دو بازه با هم، مثل داشبورد فروش
      const series = await tx
        .select({ day: tehranDay(firstAppt.firstAt), n: count() })
        .from(leads)
        .innerJoin(firstAppt, eq(firstAppt.patientId, leads.convertedPatientId))
        .where(and(gte(firstAppt.firstAt, prevFrom), lt(firstAppt.firstAt, to)))
        .groupBy(tehranDay(firstAppt.firstAt))
        .orderBy(asc(tehranDay(firstAppt.firstAt)))

      // «بیمار جدید از کجا آمد» — منبع سرنخی که در بازه نوبت گرفته
      const sources = await tx
        .select({ source: leads.source, n: count() })
        .from(leads)
        .innerJoin(firstAppt, eq(firstAppt.patientId, leads.convertedPatientId))
        .where(bookedIn(from, to))
        .groupBy(leads.source)

      // «چرا سرد شدند» — متنِ آزادی که فروش موقع بستنِ سرنخ اجباراً می‌نویسد
      const lostReasons = await tx
        .select({ reason: leads.lostReason, n: count() })
        .from(leads)
        .where(and(eq(leads.status, "lost"), isNotNull(leads.lostReason)))
        .groupBy(leads.lostReason)

      // کارت‌های کمپین: هر کمپینی که بازه‌اش با بازهٔ انتخابی هم‌پوشانی دارد
      const overlapping = and(
        lt(campaigns.startsAt, to),
        or(isNull(campaigns.endsAt), gte(campaigns.endsAt, from)),
      )
      const [campaignTotals] = await tx.select({ n: count() }).from(campaigns).where(overlapping)

      const campaignRows = await tx
        .select({
          id: campaigns.id,
          name: campaigns.name,
          channel: campaigns.channel,
          startsAt: campaigns.startsAt,
          endsAt: campaigns.endsAt,
          cost: campaigns.cost,
          audienceSize: campaigns.audienceSize,
          active: campaigns.active,
          note: campaigns.note,
          ctaCode: campaigns.ctaCode,
        })
        .from(campaigns)
        .where(overlapping)
        .orderBy(desc(campaigns.startsAt))
        .limit(12)

      // سرنخ و نوبت‌گرفتهٔ **عمرِ** کمپین (چند نوبت یک سرنخ را باد نمی‌کند)
      const campaignLeads = await tx
        .select({
          id: leads.campaignId,
          n: sql<string>`count(distinct ${leads.id})`,
          won: sql<string>`count(distinct ${appointments.patientId})`,
        })
        .from(leads)
        .leftJoin(appointments, eq(appointments.patientId, leads.convertedPatientId))
        .where(isNotNull(leads.campaignId))
        .groupBy(leads.campaignId)

      // درآمد منتسب: خدمتِ **انجام‌شده** برای بیماری که از سرنخِ آن کمپین آمده
      const campaignRevenueByCampaign = await tx
        .select({
          id: leads.campaignId,
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
        })
        .from(leads)
        .innerJoin(records, eq(records.patientId, leads.convertedPatientId))
        .where(isNotNull(leads.campaignId))
        .groupBy(leads.campaignId)

      // درآمدِ بازه — فقط خدمتِ ثبت‌شده در بازه (مبنای ROI زمانی)
      const attributed = (a: Date, b: Date) =>
        tx
          .select({ net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)` })
          .from(records)
          .innerJoin(leads, eq(leads.convertedPatientId, records.patientId))
          .where(and(gte(records.performedAt, a), lt(records.performedAt, b)))
      const [revenue] = await attributed(from, to)
      const [prevRevenue] = await attributed(prevFrom, from)

      const spentIn = async (a: Date, b: Date) => {
        const [row] = await tx
          .select({ total: sql<string>`coalesce(sum(${campaigns.cost}), 0)` })
          .from(campaigns)
          .where(startedIn(a, b))
        return num(row?.total)
      }
      const cost = await spentIn(from, to)
      const prevCost = await spentIn(prevFrom, from)

      // صورتِ CAC: سرنخِ کمپین‌های شروع‌شده در بازه که حداقل یک نوبت دارند
      const [campaignWonRow] = await tx
        .select({ n: sql<string>`count(distinct ${leads.id})` })
        .from(leads)
        .innerJoin(campaigns, eq(campaigns.id, leads.campaignId))
        .innerJoin(appointments, eq(appointments.patientId, leads.convertedPatientId))
        .where(startedIn(from, to))

      // صورتِ ROI همان جمعیت کمپین: درآمد خدمت‌های انجام‌شده (عمر کمپینِ بازه)
      const [campaignRevenue] = await tx
        .select({ net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)` })
        .from(records)
        .innerJoin(leads, eq(leads.convertedPatientId, records.patientId))
        .innerJoin(campaigns, eq(campaigns.id, leads.campaignId))
        .where(startedIn(from, to))

      return {
        won,
        prevWon,
        campaignWon: num(campaignWonRow?.n),
        openCalls: openRow?.n ?? 0,
        series,
        sources,
        lostReasons,
        campaignRows,
        campaignTotal: campaignTotals?.n ?? 0,
        campaignLeads,
        campaignRevenue: campaignRevenueByCampaign,
        revenue: num(revenue?.net),
        prevRevenue: num(prevRevenue?.net),
        windowCampaignRevenue: num(campaignRevenue?.net),
        cost,
        prevCost,
      }
    })

    const series = fillDailySeries(
      data.series.map((s) => ({ day: s.day, net: s.n })),
      prevFrom,
      raw * 2,
      from,
    )

    const leadsByCampaign = new Map(data.campaignLeads.map((r) => [r.id, r]))
    const revenueByCampaign = new Map(data.campaignRevenue.map((r) => [r.id, num(r.net)]))

    return NextResponse.json(
      {
        days: raw,
        from: from.toISOString(),
        to: to.toISOString(),
        kpis: {
          won: data.won,
          prevWon: data.prevWon,
          openCalls: data.openCalls,
          revenue: data.revenue,
          prevRevenue: data.prevRevenue,
          cost: data.cost,
          prevCost: data.prevCost,
          campaignWon: data.campaignWon,
          campaignRevenue: data.windowCampaignRevenue,
          cac: cacOf(data.cost, data.campaignWon),
          roi: roiOf(data.windowCampaignRevenue, data.cost),
        },
        series,
        campaignTotal: data.campaignTotal,
        sources: data.sources
          .map((s) => ({ source: s.source, patients: s.n }))
          .sort((a, b) => b.patients - a.patients),
        lostReasons: data.lostReasons
          .flatMap((r) => (r.reason ? [{ reason: r.reason, count: r.n }] : []))
          .sort((a, b) => b.count - a.count),
        campaigns: data.campaignRows.map((c) => {
          const stats = leadsByCampaign.get(c.id)
          const campaignLeads = num(stats?.n)
          const campaignWon = num(stats?.won)
          const campaignRevenue = revenueByCampaign.get(c.id) ?? 0
          return {
            id: c.id,
            name: c.name,
            channel: c.channel,
            startsAt: c.startsAt.toISOString(),
            endsAt: c.endsAt?.toISOString() ?? null,
            active: c.active,
            cost: c.cost,
            audienceSize: c.audienceSize,
            note: c.note,
            ctaCode: c.ctaCode,
            leads: campaignLeads,
            won: campaignWon,
            revenue: campaignRevenue,
            responseRate: c.audienceSize ? campaignLeads / c.audienceSize : null,
            cac: cacOf(c.cost, campaignWon),
            roi: roiOf(campaignRevenue, c.cost),
          }
        }),
      },
      { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    )
  },
  [...MARKETING_ROLES],
)
