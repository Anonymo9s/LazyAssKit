// داشبورد مدیر کلینیک (طرح `7a` بعلاوهٔ `7b` — مالک گفت هر دو در یک صفحه).
//
// «پول از کجا می‌آید و هفته کجا خالی می‌ماند». هیچ ردیف پرونده‌ای اینجا نیست؛
// همه چیز جمع است. بازه ۷ یا ۳۰ یا ۹۰ روزِ گذشته با مرز نیمه‌شب تهران.
import { and, count, eq, gte, inArray, isNotNull, lt, sql, type AnyColumn } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { computePeriod, deskTotal } from "@/lib/settlement-db"
import { managerDashboardProfit } from "@/lib/dashboard-profit"
import { patientReceivablesBetween } from "@/lib/dashboard-receivables-db"
import { managerRevenueNet } from "@/lib/dashboard-revenue"
import { packageMoneyWindow } from "@/lib/package-money"
import { receivedBetween } from "@/lib/cash-day"
import {
  isLostRateStatus,
  OCCUPYING_STATUSES,
  type AppointmentStatus,
} from "@/lib/appointment"
import { tehranIsoDate } from "@/lib/date"
import { parseSchedule, shiftIndexOf } from "@/lib/shifts"
import { parseManagerDashboardWindow } from "@/lib/manager-dashboard-window"

const records = schema.serviceRecords
const services = schema.serviceCatalog
const providers = schema.providers
const appts = schema.appointments

const num = (v: string | number | null) => Number(v ?? 0)

/** شمارهٔ روز هفته به وقت تهران — یکشنبه صفر، مثل `Date.getDay()` */
const weekdayOf = (col: AnyColumn) =>
  sql<number>`extract(dow from ${col} at time zone 'Asia/Tehran')::int`

/** ساعت روز به وقت تهران — مبنای تفکیک صبح و عصر */
const hourOf = (col: AnyColumn) =>
  sql<number>`extract(hour from ${col} at time zone 'Asia/Tehran')::int`

export const GET = withAuth(
  async (request, { session }) => {
    const params = new URL(request.url).searchParams
    // بازهٔ دلخواه (v1.80): `from`/`to` میلادیِ `YYYY-MM-DD`، `to` روزِ شمول —
    // همان تجزیهٔ گزارش‌ها (`reportWindow`)، سقف ۳۶۶ روز. بدون آن، `days` قدیمی.
    const window = parseManagerDashboardWindow(params)
    if (!window.ok) return jsonError(400, window.error)
    const { from, to, days: raw } = window
    const prevFrom = new Date(from.getTime() - raw * 86_400_000)

    const data = await withTenant(session.tid, async (tx) => {
      const [tenant] = await tx.select({ config: schema.tenants.config }).from(schema.tenants).limit(1)
      const schedule = parseSchedule(tenant?.config)
      // ساعت شروع هر شیفت به ترتیب — سطل‌بندی نقشهٔ حرارتی از روی همین است،
      // نه از روی مرزِ ثابت `۱۵`؛ عوض‌کردن ساعت شیفت در `tenants.config` حالا
      // نقشه را هم جابه‌جا می‌کند
      const shiftStarts = schedule.shifts.map((s) => Number(s.from.slice(0, 2)))

      // درآمد فقط از خدمتِ تأییدشده (فاز ۲) — همان قاعدهٔ تسویه؛ خدمتی که
      // پزشک ثبت کرده و پذیرش هنوز تأییدش نکرده ادعاست، نه درآمد.
      // LAZ-57: KPI درآمد = net پس از تخفیف رکورد و صندوق؛ پول دوره با همان
      // مبنای تسویه (`packageMoneyWindow` — چک/نسیه روی سررسید).
      const confirmed = isNotNull(records.confirmedAt)
      const serviceSums = (a: Date, b: Date) =>
        tx
          .select({
            amount: sql<string>`coalesce(sum(${records.amount}), 0)`,
            discount: sql<string>`coalesce(sum(${records.discount}), 0)`,
          })
          .from(records)
          .where(and(gte(records.performedAt, a), lt(records.performedAt, b), confirmed))

      // تفکیک‌های پایین رکوردمحور می‌مانند ولی net (amount − discount) نشان می‌دهند.
      const [revenueRaw] = await serviceSums(from, to)
      const [prevRevenueRaw] = await serviceSums(prevFrom, from)
      const pkgMoney = async (a: Date, b: Date) => {
        const pp = schema.packagePayments
        const [row] = await tx
          .select({
            n: sql<string>`coalesce(sum(case when ${pp.kind} = 'refund' then -${pp.amount} else ${pp.amount} end), 0)`,
          })
          .from(pp)
          .where(packageMoneyWindow(a, b))
        return Number(row?.n ?? 0)
      }
      const confirmedGross = Number(revenueRaw?.amount ?? 0)
      const confirmedDiscount = Number(revenueRaw?.discount ?? 0)
      const deskNow = await deskTotal(tx, from, to)
      const pkgNow = await pkgMoney(from, to)
      const revenue = {
        // LAZ-86: expose gross / record-discount / net separately (net still
        // subtracts desk + adds package money for the KPI «درآمد»).
        gross: String(confirmedGross),
        discount: String(confirmedDiscount),
        net: String(
          managerRevenueNet({
            confirmedAmountSum: confirmedGross,
            confirmedDiscountSum: confirmedDiscount,
            deskTotal: deskNow,
            packageNetInSettlementWindow: pkgNow,
          }),
        ),
      }
      const prevRevenue = {
        net: String(
          managerRevenueNet({
            confirmedAmountSum: Number(prevRevenueRaw?.amount ?? 0),
            confirmedDiscountSum: Number(prevRevenueRaw?.discount ?? 0),
            deskTotal: await deskTotal(tx, prevFrom, from),
            packageNetInSettlementWindow: await pkgMoney(prevFrom, from),
          }),
        ),
      }
      // دریافتیِ نقدی صندوق جدا از «سود تعهدی» است. سود داشبورد =
      // Σ clinicNetAfterMaterials بدون اجارهٔ قرارداد (LAZ-67 / #34 / LAZ-163) —
      // نه دریافتی منهای سهم ارائه‌دهنده‌ها. اجاره کارت جدا (تناسب با بازه).
      const cash = await receivedBetween(tx, from, to, { tenantConfig: tenant?.config })
      const period = await computePeriod(tx, from, to)
      const profitTotals = managerDashboardProfit(period, { from, to })
      const receivables = await patientReceivablesBetween(tx, from, to)

      // وضعیت نوبت‌های بازه — یک کوئری، بقیه از رویش حساب می‌شوند
      const statusRows = await tx
        .select({ status: appts.status, n: count() })
        .from(appts)
        .where(and(gte(appts.startsAt, from), lt(appts.startsAt, to)))
        .groupBy(appts.status)

      // درآمد به تفکیک روز هفته (میلهٔ نمودار `7a`)
      const byWeekday = await tx
        .select({
          weekday: weekdayOf(records.performedAt),
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
        })
        .from(records)
        .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
        .groupBy(weekdayOf(records.performedAt))

      // ترکیب درمان: سهم هر دستهٔ خدمت از درآمد و از شمار رکوردها.
      // ⚠️ دستهٔ خدمت اختیاری است و در دادهٔ واقعیِ این دفتر **هیچ خدمتی دسته
      // ندارد** — با گروه‌بندی روی `category` خام، کلِ نمودار یک میلهٔ «بدون
      // دستهٔ ۱۰۰٪» می‌شد که هیچ چیزی نمی‌گفت. نام خودِ خدمت جانشین می‌شود:
      // بدترین حالتش «به تفکیک خدمت» است، نه یک میلهٔ بی‌معنی.
      // ⚠️ پیشوند لازم است: بدون آن، دستهٔ «لیزر» و خدمتِ بی‌دستهٔ نامِ «لیزر»
      // در یک سطل جمع می‌شدند و یک میله نیمی دسته و نیمی خدمت می‌شد
      const mixKey = sql<string>`coalesce('c:' || ${services.category}, 's:' || ${services.name})`
      const byCategory = await tx
        .select({
          category: mixKey,
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
          n: count(),
        })
        .from(records)
        .innerJoin(services, eq(services.id, records.serviceId))
        .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
        .groupBy(mixKey)

      // جدول per-پزشک: نوبت، درآمد (gross/discount/net پس از تخفیف رکورد)
      const providerRevenue = await tx
        .select({
          id: providers.id,
          name: providers.name,
          gross: sql<string>`coalesce(sum(${records.amount}), 0)`,
          discount: sql<string>`coalesce(sum(${records.discount}), 0)`,
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
        })
        .from(records)
        .innerJoin(providers, eq(providers.id, records.providerId))
        .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
        .groupBy(providers.id, providers.name)

      const [overPriceCount] = await tx
        .select({ n: count() })
        .from(records)
        .where(
          and(
            gte(records.performedAt, from),
            lt(records.performedAt, to),
            isNotNull(records.overPriceExplanation),
          ),
        )

      const providerAppts = await tx
        .select({
          id: providers.id,
          name: providers.name,
          total: count(),
          // `expired` excluded — ops cleanup must not inflate cancel/no-show rates (LAZ-68)
          canceled: sql<string>`count(*) filter (where ${appts.status} in ('canceled','no_show'))`,
        })
        .from(appts)
        .innerJoin(providers, eq(providers.id, appts.providerId))
        .where(and(gte(appts.startsAt, from), lt(appts.startsAt, to)))
        .groupBy(providers.id, providers.name)

      // نقشهٔ حرارتی روز×شیفت (`7b`) — فقط نوبت‌های اشغال‌کننده
      const heat = await tx
        .select({
          weekday: weekdayOf(appts.startsAt),
          hour: hourOf(appts.startsAt),
          n: count(),
        })
        .from(appts)
        .where(
          and(
            gte(appts.startsAt, from),
            lt(appts.startsAt, to),
            inArray(appts.status, [...OCCUPYING_STATUSES]),
          ),
        )
        .groupBy(weekdayOf(appts.startsAt), hourOf(appts.startsAt))

      // جزئیات فروش (v1.80): هر خدمت با شمار و مبلغ خالص، فروش دوره‌ها، و
      // درآمد روزبه‌روز — مالک می‌خواهد ببیند «فروش دقیقاً از چه بوده»
      const byService = await tx
        .select({
          id: services.id,
          name: services.name,
          n: count(),
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
        })
        .from(records)
        .innerJoin(services, eq(services.id, records.serviceId))
        .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
        .groupBy(services.id, services.name)
      const [packageSales] = await tx
        .select({
          n: count(),
          price: sql<string>`coalesce(sum(${schema.patientPackages.priceAtSale}), 0)`,
          paid: sql<string>`coalesce(sum(${schema.patientPackages.paidAmount}), 0)`,
        })
        .from(schema.patientPackages)
        .where(and(gte(schema.patientPackages.createdAt, from), lt(schema.patientPackages.createdAt, to)))
      const dayOf = sql<string>`to_char(${records.performedAt} at time zone 'Asia/Tehran', 'YYYY-MM-DD')`
      const byDay = await tx
        .select({
          day: dayOf,
          n: count(),
          net: sql<string>`coalesce(sum(${records.amount} - ${records.discount}), 0)`,
        })
        .from(records)
        .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
        .groupBy(dayOf)
        .orderBy(dayOf)

      // مراجع بازگشتی: بیش از یک رکورد در بازه
      const [returning] = await tx
        .select({
          repeat: sql<string>`count(*) filter (where c > 1)`,
          all: sql<string>`count(*)`,
        })
        .from(
          tx
            .select({ patientId: records.patientId, c: count().as("c") })
            .from(records)
            .where(and(gte(records.performedAt, from), lt(records.performedAt, to), confirmed))
            .groupBy(records.patientId)
            .as("per_patient"),
        )

      return {
        schedule,
        shiftStarts,
        revenueGross: num(revenue?.gross ?? null),
        revenueDiscount: num(revenue?.discount ?? null),
        revenue: num(revenue?.net ?? null),
        received: cash.received,
        receivedByMethod: cash.byMethod,
        ...profitTotals,
        patientReceivables: receivables.patientReceivables,
        serviceOutstanding: receivables.serviceOutstanding,
        packageOutstanding: receivables.packageOutstanding,
        prevRevenue: num(prevRevenue?.net ?? null),
        statusRows,
        byWeekday,
        byCategory,
        providerRevenue,
        providerAppts,
        heat,
        returning,
        byService,
        packageSales,
        byDay,
        overPriceCount: overPriceCount?.n ?? 0,
      }
    })

    const totalAppointments = data.statusRows.reduce((n, r) => n + r.n, 0)
    const lost = data.statusRows
      .filter((r) => isLostRateStatus(r.status as AppointmentStatus))
      .reduce((n, r) => n + r.n, 0)
    const occupying = data.statusRows
      .filter((r) => (OCCUPYING_STATUSES as readonly string[]).includes(r.status))
      .reduce((n, r) => n + r.n, 0)

    // ظرفیت مرجع: روزهای باز × شمار شیفت × `load.reference`. سقف نیست، فقط مخرج.
    const openDays = Array.from({ length: raw }, (_, i) => {
      const d = new Date(to.getTime() - (i + 1) * 86_400_000)
      return tehranIsoDate(d)
    }).filter((iso) => {
      const weekday = new Date(`${iso}T12:00:00+03:30`).getUTCDay()
      return !data.schedule.closedWeekdays.includes(weekday) && !data.schedule.closedDates.includes(iso)
    }).length
    const capacity = openDays * data.schedule.shifts.length * data.schedule.load.reference

    const providerMap = new Map<
      string,
      {
        id: string
        name: string
        gross: number
        discount: number
        net: number
        appointments: number
        canceled: number
      }
    >()
    for (const p of data.providerAppts)
      providerMap.set(p.id, {
        id: p.id,
        name: p.name,
        gross: 0,
        discount: 0,
        net: 0,
        appointments: p.total,
        canceled: num(p.canceled),
      })
    for (const p of data.providerRevenue) {
      const row = providerMap.get(p.id) ?? {
        id: p.id,
        name: p.name,
        gross: 0,
        discount: 0,
        net: 0,
        appointments: 0,
        canceled: 0,
      }
      row.gross = num(p.gross)
      row.discount = num(p.discount)
      row.net = num(p.net)
      providerMap.set(p.id, row)
    }

    return NextResponse.json(
      {
        days: raw,
        from: from.toISOString(),
        to: to.toISOString(),
        kpis: {
          /** Gross confirmed service amounts (rial) before record discounts */
          gross: data.revenueGross,
          /** Σ service_records.discount in window */
          discount: data.revenueDiscount,
          /** Net after record + desk discounts + package window money */
          revenue: data.revenue,
          received: data.received,
          receivedByMethod: data.receivedByMethod,
          providerShares: data.providerShares,
          clinicShare: data.clinicShare,
          materials: data.materials,
          /**
           * Σ clinicNetAfterMaterials minus contract rent — not cash − shares
           * (LAZ-163 display; settlement rows unchanged)
           */
          profit: data.profit,
          /** Contract rent pro-rated to dashboard window days / days-in-month */
          contractRent: data.contractRent,
          contractRentFull: data.contractRentFull,
          /** Outstanding unpaid (visit math + package sale balance in window) */
          patientReceivables: data.patientReceivables,
          serviceOutstanding: data.serviceOutstanding,
          packageOutstanding: data.packageOutstanding,
          prevRevenue: data.prevRevenue,
          overPriceCount: data.overPriceCount,
          /**
           * ⚠️ `null` یعنی «نمی‌دانیم»، صفر یعنی «خالی بود» — و این دو یکی
           * نیستند (یافتهٔ بازبینی v1.39). اشغال و لغو **فقط** از `appointments`
           * می‌آیند، ولی ثبتِ خدمت بدون نوبت یک مسیرِ پشتیبانی‌شده است
           * (`service_records.appointment_id` عمداً `nullable` است). دفتری که
           * نوبت ثبت نمی‌کند، کنارِ درآمدِ میلیاردی «اشغال ۰٪» می‌دید.
           */
          occupancy: totalAppointments > 0 && capacity > 0 ? occupying / capacity : null,
          lostRatio: totalAppointments > 0 ? lost / totalAppointments : null,
          returningRatio:
            num(data.returning?.all ?? null) > 0
              ? num(data.returning?.repeat ?? null) / num(data.returning?.all ?? null)
              : 0,
          appointments: totalAppointments,
        },
        // شنبه اول است تا با تقویم برنامه یکی باشد (`Date.getDay()`: شنبه شش)
        weekdays: [6, 0, 1, 2, 3, 4, 5].map((w) => ({
          weekday: w,
          net: num(data.byWeekday.find((r) => r.weekday === w)?.net ?? null),
          closed: data.schedule.closedWeekdays.includes(w),
        })),
        mix: data.byCategory
          // پیشوندِ کلید فقط برای تفکیکِ سطل بود، نه برای نمایش
          .map((c) => ({
            category: (c.category ?? "").slice(2) || "بدون دسته",
            net: num(c.net),
            records: c.n,
          }))
          .sort((a, b) => b.net - a.net),
        providers: [...providerMap.values()].sort((a, b) => b.net - a.net),
        heatmap: [6, 0, 1, 2, 3, 4, 5].map((w) => ({
          weekday: w,
          closed: data.schedule.closedWeekdays.includes(w),
          // برچسب از `tenants.config` می‌آید، پس رابط با `key` وصل می‌شود نه اندیس
          shifts: data.schedule.shifts.map((s, i) => ({
            key: s.key,
            label: s.label,
            count: data.heat
              .filter((h) => h.weekday === w && shiftIndexOf(data.shiftStarts, h.hour) === i)
              .reduce((n, h) => n + h.n, 0),
          })),
        })),
        reference: data.schedule.load.reference,
        sales: {
          services: data.byService
            .map((s) => ({ id: s.id, name: s.name, records: s.n, net: num(s.net) }))
            .sort((a, b) => b.net - a.net),
          packages: {
            count: data.packageSales?.n ?? 0,
            price: num(data.packageSales?.price ?? null),
            paid: num(data.packageSales?.paid ?? null),
          },
          days: data.byDay.map((d) => ({ day: d.day, records: d.n, net: num(d.net) })),
        },
      },
      { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    )
  },
  ["management"],
)
