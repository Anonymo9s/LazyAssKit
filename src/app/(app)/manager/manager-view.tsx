"use client"

// داشبورد مدیر کلینیک — تصمیم مالک ۲۰۲۶-۰۸-۱۰: **هر دو** طرح `7a` و `7b` در
// یک صفحه. بالا کارت‌های جمله‌ای `7b`، بعد چهار `KPI` و نمودارهای `7a`، و ته
// صفحه نقشهٔ حرارتی روز×شیفت.
import * as React from "react"
import Link from "next/link"

import { apiFetch } from "@/components/fetcher"
import { ProgressBar, Skeleton } from "@/components/design-bits"
import { formatDelta, formatRial } from "@/components/money"
import { formatJalali, formatJalaliLong, jalaliTextToIso, tehranIsoDate } from "@/lib/date"
import { Input } from "@/components/ui/input"
import { toPersianDigits } from "@/lib/digits"
import {
  OccupancyHeatmap,
  TreatmentMix,
  WeekdayBars,
  WEEKDAY_LABEL as WEEKDAY_NAME,
  type HeatRow,
  type MixSlice,
  type WeekdayBar,
} from "./manager-charts"

type Dashboard = {
  days: number
  from: string
  to: string
  kpis: {
    /** ناخالص خدمت‌های تأییدشده */
    gross: number
    /** جمع تخفیف رکورد */
    discount: number
    revenue: number
    prevRevenue: number
    /** پولِ واقعاً گرفته‌شده در بازه (بدون چک و نسیه) — «دریافتی نقدی صندوق» */
    received: number
    receivedByMethod: Record<"pos" | "cash" | "transfer" | "cheque" | "credit", number>
    /** سهمِ ارائه‌دهنده‌ها طبق موتور تسویه برای همین بازه */
    providerShares: number
    /** سهم کلینیک قبل از مواد (SALES) / پس از مواد (PROFIT)، بدون اجاره */
    clinicShare: number
    /** هزینهٔ مواد مصرفی در بازه */
    materials: number
    /**
     * Σ clinicNetAfterMaterials minus rent — «سود تعهدی (کار انجام‌شده)»
     * (نه دریافتی − سهم؛ اجاره در کارت KPI نیست)
     */
    profit: number
    /** Optional API field; rent KPI card removed (LAZ-165) */
    contractRent?: number
    contractRentFull?: number
    /** طلب از بیماران: ماندهٔ خدمت تأییدشده + ماندهٔ دورهٔ فروخته‌شده در بازه */
    patientReceivables: number
    serviceOutstanding?: number
    packageOutstanding?: number
    /** `null` یعنی این بازه نوبتی نداشت و نسبت ساختنی نیست — نه «صفر درصد» */
    occupancy: number | null
    lostRatio: number | null
    returningRatio: number
    appointments: number
    overPriceCount: number
  }
  weekdays: WeekdayBar[]
  mix: MixSlice[]
  providers: {
    id: string
    name: string
    gross: number
    discount: number
    net: number
    appointments: number
    canceled: number
  }[]
  heatmap: HeatRow[]
  reference: number
  sales: {
    services: { id: string; name: string; records: number; net: number }[]
    packages: { count: number; price: number; paid: number }
    days: { day: string; records: number; net: number }[]
  }
}

/** روزِ بعد از `YYYY-MM-DD` — پاسخ سرور `to` را نیم‌باز (روزِ بعدِ شمول) برمی‌گرداند */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
/** بازهٔ دلخواه: دو تاریخ شمسی `۱۴۰۵/۰۶/۰۱` که به میلادی `YYYY-MM-DD` می‌روند */
type CustomRange = { from: string; to: string }

const RANGES = [7, 30, 90]
const pct = (v: number) => `${toPersianDigits(String(Math.round(v * 100)))}٪`

const TONE = {
  good: { stripe: "bg-status-done", action: "border-status-done text-status-done-fg" },
  warn: { stripe: "bg-status-booked", action: "border-status-booked text-status-booked-fg" },
  bad: { stripe: "bg-status-noshow", action: "border-status-noshow text-status-noshow-fg" },
} as const

/**
 * کارت یافته‌ای `7b` — **اول جمله، بعد عدد**. یک نوار رنگی لبهٔ شروع، جملهٔ
 * یافته، توضیح، عدد پشتیبان، و یک اقدام که مدیر را به همان صفحه می‌برد.
 */
function InsightCard({
  tone,
  title,
  detail,
  metric,
  metricLabel,
  action,
}: {
  tone: keyof typeof TONE
  title: string
  detail: string
  metric?: string
  metricLabel?: string
  action?: { label: string; href: string }
}) {
  return (
    <article className="relative flex flex-wrap items-center gap-[22px] overflow-hidden rounded-2xl border bg-card px-5 py-[18px]">
      <span className={`absolute inset-y-0 start-0 w-1 ${TONE[tone].stripe}`} aria-hidden />
      <div className="min-w-[16rem] flex-1">
        <p className="text-[15px] font-medium">{title}</p>
        <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{detail}</p>
      </div>
      {metric && (
        <div className="flex-none text-center">
          <div className="font-heading text-[30px] font-semibold tabular-nums">{metric}</div>
          {metricLabel && <div className="text-[11px] text-muted-foreground">{metricLabel}</div>}
        </div>
      )}
      {action && (
        <Link
          href={action.href}
          className={`flex flex-none items-center rounded-[11px] border px-[15px] py-[9px] text-[12px] font-medium max-md:min-h-[44px] ${TONE[tone].action}`}
        >
          {action.label}
        </Link>
      )}
    </article>
  )
}

/** کارت `KPI` طرح `7a` — بدون آیکن: برچسب ۱۱٫۵، عدد ۲۴/۶۰۰، و یک خط پشتیبان */
function KpiCard({
  label,
  value,
  amber,
  href,
  children,
}: {
  label: string
  value: string
  amber?: boolean
  /** Drill-down detail page for this metric (ticket 09) */
  href?: string
  children?: React.ReactNode
}) {
  const body = (
    <>
      <div className="text-[11.5px] text-muted-foreground">{label}</div>
      {/* طرح ۲۴ است، ولی متریک قلم برنامه پهن‌تر است و مبلغ ریالی در ستون
          ۲۳۴ پیکسلی به دو خط می‌شکست؛ ۲۲ تک‌خطی از ۲۴ دوخطی به طرح نزدیک‌تر است */}
      <div
        className={`mt-1 truncate font-heading text-[22px] font-semibold tabular-nums ${
          amber ? "text-status-booked-fg" : ""
        }`}
      >
        {value}
      </div>
      <div className="mt-1.5">{children}</div>
    </>
  )
  if (href) {
    return (
      <Link
        href={href}
        className="rounded-2xl border bg-card px-[17px] py-4 transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-ring"
      >
        {body}
      </Link>
    )
  }
  return <div className="rounded-2xl border bg-card px-[17px] py-4">{body}</div>
}

/** جزئیات فروش (v1.80) — جدول خدمت‌ها، خط فروش دوره، و روزبه‌روز (جمع‌شده) */
function SalesDetail({
  sales,
  revenue,
  rangeQs,
}: {
  sales: Dashboard["sales"]
  revenue: number
  rangeQs: string
}) {
  const total = sales.services.reduce((s, r) => s + r.net, 0)
  const cell = "py-[9px] text-[12.5px] tabular-nums"
  return (
    <section className="rounded-2xl border bg-card px-5 py-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-heading text-[13.5px] font-medium">جزئیات فروش</h2>
        <span className="text-[11.5px] text-muted-foreground">
          خدمت‌های تأییدشدهٔ بازه · جمع {formatRial(total)}
          {total !== revenue && ` · با پول دوره‌ها ${formatRial(revenue)}`}
        </span>
      </div>
      {sales.services.length === 0 ? (
        <p className="py-8 text-center text-[12.5px] text-muted-foreground">در این بازه خدمت تأییدشده‌ای نیست</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[28rem]">
            <thead>
              <tr className="text-[11px] text-muted-foreground">
                {["خدمت", "تعداد", "مبلغ خالص", "سهم"].map((h) => (
                  <th key={h} scope="col" className="pb-2 text-start font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sales.services.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className={cell}>
                    <Link
                      href={`/manager/drilldown/service/${r.id}?${rangeQs}`}
                      className="font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {r.name}
                    </Link>
                  </td>
                  <td className={cell}>{toPersianDigits(String(r.records))}</td>
                  <td className={cell}>{formatRial(r.net)}</td>
                  <td className={cell}>{total > 0 ? pct(r.net / total) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 border-t pt-3 text-[12px]">
        <Link
          href={`/manager/drilldown/packages?${rangeQs}`}
          className="font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          فروش دوره در این بازه
        </Link>
        : {toPersianDigits(String(sales.packages.count))} دوره به ارزش{" "}
        {formatRial(sales.packages.price)}؛ دریافتی هنگام فروش {formatRial(sales.packages.paid)}.
        <span className="text-muted-foreground"> (پول دوره در KPI درآمد با مبنای تسویه می‌آید: چک/نسیه روی سررسید؛ جلسه‌ها مبلغ ندارند.)</span>
      </p>
      {sales.days.length > 0 && (
        <details className="mt-3 border-t pt-3">
          <summary className="cursor-pointer text-[12.5px] font-medium">روزبه‌روز ({toPersianDigits(String(sales.days.length))} روز)</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[20rem]">
              <tbody>
                {sales.days.map((d) => (
                  <tr key={d.day} className="border-t">
                    <td className={cell}>{formatJalali(`${d.day}T12:00:00+03:30`, "EEEE d MMMM")}</td>
                    <td className={cell}>{toPersianDigits(String(d.records))} خدمت</td>
                    <td className={cell}>{formatRial(d.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  )
}

export function ManagerView() {
  const [days, setDays] = React.useState(7)
  const [custom, setCustom] = React.useState<CustomRange | null>(null)
  const [customOpen, setCustomOpen] = React.useState(false)
  const [fromText, setFromText] = React.useState("")
  const [toText, setToText] = React.useState("")
  const [rangeError, setRangeError] = React.useState<string | null>(null)
  const [data, setData] = React.useState<Dashboard | null>(null)
  // خطای `fetch` قبلاً فقط `toast` می‌شد و `data` دست‌نخورده می‌ماند، یعنی صفحه
  // تا ابد اسکلت نشان می‌داد. حالا حالت خطا صریح است و «تلاش دوباره» دارد.
  const [error, setError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null)
  const [alerts, setAlerts] = React.useState<{ id: string; title: string; detail: string; href?: string }[]>([])
  // «کهنه» مشتق است: تا وقتی پاسخ برای **همین** بازه نرسیده، داده به درد نمی‌خورد.
  // این‌طور `setState` داخل `effect` هم لازم نمی‌شود.
  // بازهٔ دلخواه با `from`/`to` پاسخ سنجیده می‌شود، بازهٔ آماده با `days`
  const stale =
    !data ||
    !data.kpis ||
    (custom
      ? tehranIsoDate(data.from) !== custom.from || tehranIsoDate(data.to) !== nextDay(custom.to)
      : data.days !== days)
  // خطا فقط وقتی صفحه را می‌گیرد که داده‌ای برای نشان‌دادن نباشد. برگشتن به بازه‌ای
  // که از قبل بارگذاری شده باید محتوا بدهد، نه پیام خطای بازهٔ دیگر.
  const showError = error !== null && stale

  React.useEffect(() => {
    let stale = false
    apiFetch<Dashboard>(
      custom ? `/api/v1/manager-dashboard?from=${custom.from}&to=${custom.to}` : `/api/v1/manager-dashboard?days=${days}`,
    )
      .then((d) => {
        if (stale) return
        setData(d)
        setUpdatedAt(new Date())
        setError(null)
      })
      .catch((e: Error) => !stale && setError(e.message))
    return () => {
      stale = true
    }
  }, [days, custom, retry])

  React.useEffect(() => {
    let gone = false
    apiFetch<{ alerts: { id: string; title: string; detail: string; href?: string }[] }>("/api/v1/management-alerts")
      .then((d) => {
        if (!gone) setAlerts(d.alerts)
      })
      .catch(() => {
        if (!gone) setAlerts([])
      })
    return () => {
      gone = true
    }
  }, [retry])

  // «۲۰ تیر تا ۱۹ مرداد ۱۴۰۵» — خط بالای تیتر در طرح همین بازه است.
  // `formatJalali` خودش تهران است؛ لحظهٔ خام بده، نه `tehranNow` (دوبار شیفت).
  const range = React.useMemo(() => {
    if (custom) {
      // ظهر تهران تا مرز نیمه‌شب هیچ timezone‌ای روز را عقب نبرد
      return `${formatJalali(`${custom.from}T12:00:00+03:30`, "d MMMM yyyy")} تا ${formatJalaliLong(`${custom.to}T12:00:00+03:30`)}`
    }
    const end = new Date()
    const start = new Date(end.getTime() - (days - 1) * 86_400_000)
    return `${formatJalali(start, "d MMMM")} تا ${formatJalaliLong(end)}`
  }, [days, custom])
  const applyCustom = (e: React.FormEvent) => {
    e.preventDefault()
    const from = jalaliTextToIso(fromText)
    const to = jalaliTextToIso(toText)
    if (!from || !to) return setRangeError("تاریخ شمسی را مثل 1405/06/01 بنویسید (ارقام فارسی هم قبول است)")
    if (to < from) return setRangeError("پایان بازه باید بعد از شروع باشد")
    setRangeError(null)
    setCustom({ from, to })
  }

  const k = data?.kpis
  const openDays = data?.weekdays.filter((w) => !w.closed) ?? []
  const quiet = [...openDays].sort((a, b) => a.net - b.net).slice(0, 2)
  const busiest = [...openDays].sort((a, b) => b.net - a.net)[0]
  // Keep drill-down pages on the same window the manager is viewing
  const rangeQs = custom ? `from=${custom.from}&to=${custom.to}` : `days=${days}`
  const drill = (metric: string) => `/manager/drilldown/${metric}?${rangeQs}`

  return (
    <div className="flex flex-col">
      {/* سربرگ تمام‌عرض کارت `7a`: خط تاریخ ۱۲٫۵ بعلاوهٔ تیتر ۲۴/۵۰۰ و کلید بازه */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b bg-card px-[26px] py-[22px]">
        <div>
          <div className="text-[12.5px] text-muted-foreground">{range}</div>
          <h1 className="mt-[3px] font-heading text-[24px] font-medium">داشبورد</h1>
        </div>
        <div className="flex gap-[4px] rounded-[12px] bg-muted p-[4px]">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={!custom && days === d}
              // `setError(null)` اینجا **نباشد**: کلیک روی بازهٔ فعالِ فعلی
              // `days` را عوض نمی‌کند، پس `effect` دوباره اجرا نمی‌شد و صفحه
              // بی‌خطا و بی‌داده روی اسکلتِ بی‌راه‌خروج می‌ماند. پاک‌کردن خطا
              // کار `then` است و «تلاش دوباره» راه صریحش
              onClick={() => {
                setCustom(null)
                setDays(d)
              }}
              className={`rounded-[9px] px-[14px] py-[7px] text-[12px] transition-colors max-md:min-h-[44px] ${
                !custom && days === d
                  ? "bg-card font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {toPersianDigits(String(d))} روز
            </button>
          ))}
          <button
            type="button"
            aria-pressed={Boolean(custom)}
            aria-expanded={customOpen}
            onClick={() => setCustomOpen((v) => !v)}
            className={`rounded-[9px] px-[14px] py-[7px] text-[12px] transition-colors max-md:min-h-[44px] ${
              custom ? "bg-card font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            بازهٔ دلخواه
          </button>
        </div>
        {/* بازهٔ دلخواه (v1.80): «از ۱ شهریور تا ۱۸ شهریور» — دو تاریخ شمسی، تا ۳۶۶ روز */}
        {customOpen && (
          <form onSubmit={applyCustom} className="flex w-full flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
              از تاریخ
              <Input
                dir="ltr"
                type="text"
                autoComplete="off"
                value={fromText}
                onChange={(e) => setFromText(e.target.value)}
                placeholder="1405/06/01"
                className="w-[130px] text-center"
                aria-label="از تاریخ (شمسی)"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
              تا تاریخ
              <Input
                dir="ltr"
                type="text"
                autoComplete="off"
                value={toText}
                onChange={(e) => setToText(e.target.value)}
                placeholder="1405/06/18"
                className="w-[130px] text-center"
                aria-label="تا تاریخ (شمسی)"
              />
            </label>
            <button
              type="submit"
              className="h-[38px] rounded-[10px] border border-primary px-4 text-[12.5px] font-medium text-accent-foreground transition-colors hover:bg-accent max-md:min-h-[44px]"
            >
              نمایش بازه
            </button>
            {rangeError && (
              <span role="alert" className="text-[11.5px] text-destructive">
                {rangeError}
              </span>
            )}
          </form>
        )}
      </header>

      <div className="flex flex-col gap-[18px] px-[26px] py-5">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <button type="button" className="rounded-md border px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setRetry((n) => n + 1)}>به‌روزرسانی گزارش</button>
        <span role="status">{updatedAt ? `آخرین دریافت موفق: ${updatedAt.toLocaleTimeString("fa-IR", { timeZone: "Asia/Tehran" })}` : "در انتظار دریافت"}</span>
        {error && !showError && <span role="alert" className="text-destructive">{error}؛ اطلاعات نمایش‌داده‌شده قبلی است.</span>}
      </div>
      <details className="rounded-xl border bg-card p-3 text-sm leading-7">
        <summary className="cursor-pointer font-medium">تعریف اعداد مالی و مسیر بررسی</summary>
        <p>درآمد این صفحه خالص خدمات تأییدشده است (مبلغ منهای تخفیف رکورد و تخفیف/استرداد صندوق) بر اساس تاریخ انجام به وقت تهران، به‌علاوهٔ پول دوره‌ها با همان مبنای تسویه (نقد/کارت هنگام دریافت؛ چک و نسیه هنگام سررسید). تفکیک‌ها (روز هفته، دسته و ارائه‌دهنده) خالص خدمات‌اند بدون پخش تخفیف صندوق. «دریافتی نقدی صندوق» پول واقعاً گرفته‌شده بر اساس روز صندوق است (بدون چک و نسیه). «سود تعهدی (کار انجام‌شده)» سهم کلینیک پس از مواد از خدمات و دوره‌هاست — بدون اجارهٔ قرارداد. «طلب از بیماران» ماندهٔ پرداخت‌نشدهٔ خدمت‌های تأییدشدهٔ همین بازه (همان معادلهٔ صندوق) به‌علاوهٔ ماندهٔ دوره‌های فروخته‌شده در بازه است و با کلیک جزئیات کامل را نشان می‌دهد. سود تعهدی می‌تواند از دریافتی بزرگ‌تر باشد چون کار تأییدشدهٔ پرداخت‌نشده را هم می‌شمارد. همه مبالغ ریال‌اند.</p>
        <div className="flex flex-wrap gap-4"><Link className="underline" href="/cash">بررسی دریافت‌ها و اصلاحات صندوق</Link><Link className="underline" href="/settlements">بررسی سهم‌ها در تسویه</Link><Link className="underline" href="/recalls#recall-bucket-overdue">اقدام روی پیگیری‌های عقب‌افتاده</Link></div>
      </details>
      {alerts.length > 0 && (
        <ul className="flex flex-col gap-2">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <Link href={alert.href ?? "/flow"} className="block rounded-xl border bg-card px-4 py-3 text-sm hover:bg-muted">
                <span className="font-medium">{alert.title}</span>
                <span className="mt-1 block text-[12px] text-muted-foreground">{alert.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {showError ? (
        // اسکلتِ همیشگی به مدیر می‌گفت «در حال آمدن است» در حالی که هرگز نمی‌آمد
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center">
          <p className="text-[13.5px] font-medium">داشبورد بارگذاری نشد</p>
          <p className="max-w-md text-[12px] text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => {
              setError(null)
              setRetry((n) => n + 1)
            }}
            className="rounded-[11px] border border-primary px-[15px] py-[9px] text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent max-md:min-h-[44px]"
          >
            تلاش دوباره
          </button>
        </div>
      ) : stale || !data || !k ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {/* «سه چیز که این بازه فرق کرد» — کارت‌های یافته‌ای `7b`، تمام‌عرض.
              در موبایل بعد از `KPI`ها می‌آیند: این دو کارت حدود ۳۸۰ پیکسل بالای
              صفحه را می‌گرفتند و «درآمد» بعد از آن‌ها. مالک روی گوشی اول عدد
              می‌خواهد، بعد تحلیل. دسکتاپ ترتیب طرح `7b` را نگه می‌دارد. */}
          <div className="flex flex-col gap-3">
            <InsightCard
              tone={k.revenue >= k.prevRevenue ? "good" : "bad"}
              title={
                k.revenue >= k.prevRevenue
                  ? `درآمد این بازه ${formatRial(k.revenue)} شد`
                  : `درآمد این بازه به ${formatRial(k.revenue)} افت کرد`
              }
              detail={
                k.prevRevenue > 0
                  ? `بازهٔ قبلی ${formatRial(k.prevRevenue)} بود${busiest ? `؛ پرکارترین روز ${WEEKDAY_NAME[busiest.weekday]} است` : ""}. ظرفیت‌دادن به همان روز بیشترین اثر را دارد.`
                  : "بازهٔ قبلی داده‌ای ندارد، پس درصد رشد معنا نمی‌دهد."
              }
              metric={
                k.prevRevenue > 0
                  ? formatDelta((k.revenue - k.prevRevenue) / k.prevRevenue)
                  : undefined
              }
              metricLabel={k.prevRevenue > 0 ? "نسبت به بازهٔ قبل" : undefined}
              action={{ label: "دیدن برنامهٔ شیفت", href: "/appointments?schedule=1" }}
            />
            {/* هر دو کارت روی جدول نوبت‌ها بنا شده‌اند. دفتری که خدمت را بدون
                نوبت ثبت می‌کند عددی ندارد، و «۰٪» دروغ بود — سرور `null`
                می‌فرستد و این‌جا جای عدد، دلیلش نوشته می‌شود (v1.39) */}
            {k.lostRatio === null ? (
              <InsightCard
                tone="warn"
                title="نوبتی در این بازه ثبت نشده"
                detail="لغو و غیبت و اشغال ظرفیت از جدول نوبت‌ها می‌آیند. اگر خدمت‌ها بدون نوبت ثبت می‌شوند، این دو عدد ساخته نمی‌شوند — درآمد و سبد درمان‌ها مستقل‌اند و درست‌اند."
                action={{ label: "ثبت نوبت", href: "/appointments" }}
              />
            ) : (
              <InsightCard
                tone={k.lostRatio > 0.1 ? "bad" : "good"}
                title={`${pct(k.lostRatio)} نوبت‌ها لغو یا غیبت شد`}
                detail={`از ${toPersianDigits(String(k.appointments))} نوبت این بازه. یادآوری پیامکی عصرِ روز قبل، تاریخچهٔ خوبی در کلینیک‌های مشابه دارد.`}
                metric={toPersianDigits(String(Math.round(k.lostRatio * k.appointments)))}
                metricLabel="نوبت لغوشده"
                action={{ label: "بررسی پیگیری‌های عقب‌افتاده", href: "/recalls#recall-bucket-overdue" }}
              />
            )}
            {k.occupancy !== null && (
              <InsightCard
                tone={k.occupancy >= 0.7 ? "good" : "warn"}
                title={`اشغال ظرفیت ${pct(k.occupancy)} است`}
                detail={
                  // با یک روزِ باز، خلوت‌ترین و پرکارترین یکی می‌شوند و جمله بی‌معنا
                  quiet.length > 1
                    ? `خلوت‌ترین روزها ${quiet.map((q) => WEEKDAY_NAME[q.weekday]).join(" و ")} است؛ جابه‌جایی یک شیفت به روز پرکار، ظرفیت خالی را کم می‌کند.`
                    : "برای مقایسهٔ روزها دستِ‌کم دو روز کاری با داده لازم است."
                }
                metric={pct(k.occupancy)}
                metricLabel={`مخرج ${toPersianDigits(String(data.reference))} نوبت در شیفت`}
                action={{ label: "سبد درمان‌ها", href: "/services" }}
              />
            )}
          </div>

          {/* `KPI` طرح `7a` — بدون آیکن، عدد بزرگ، یک خط پشتیبان */}
          {/* `order-first` نه `order-1`: بقیهٔ خواهرها `order: 0` دارند و هر
              عدد مثبتی آن‌ها را جلو می‌انداخت */}
          <div className="grid gap-[14px] sm:grid-cols-2 xl:grid-cols-4 max-md:order-first">
            <KpiCard label="درآمد" value={formatRial(k.revenue)} href={drill("revenue")}>
              <span className="block text-[11.5px] text-muted-foreground tabular-nums">
                ناخالص {formatRial(k.gross ?? 0)} · تخفیف {formatRial(k.discount ?? 0)} · خالص پس از
                صندوق و دوره
                {k.overPriceCount > 0
                  ? ` · ${toPersianDigits(String(k.overPriceCount))} ثبت بالاتر از کاتالوگ`
                  : ""}
              </span>
              {k.prevRevenue > 0 ? (
                <span
                  className={`text-[11.5px] tabular-nums ${
                    k.revenue >= k.prevRevenue ? "text-status-done-fg" : "text-status-noshow-fg"
                  }`}
                >
                  {formatDelta((k.revenue - k.prevRevenue) / k.prevRevenue)} نسبت به بازهٔ قبل
                </span>
              ) : (
                <span className="text-[11.5px] text-muted-foreground">بازهٔ قبلی داده ندارد</span>
              )}
            </KpiCard>
            {/* دریافتی نقدی صندوق جدا از سود تعهدی (LAZ-67 / #34 / LAZ-163) */}
            <KpiCard label="دریافتی نقدی صندوق" value={formatRial(k.received)} href={drill("received")}>
              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                کارت‌خوان {formatRial(k.receivedByMethod.pos)} · کارت‌به‌کارت {formatRial(k.receivedByMethod.transfer)} · نقدی{" "}
                {formatRial(k.receivedByMethod.cash)}
              </span>
            </KpiCard>
            <KpiCard
              label="سود تعهدی (کار انجام‌شده)"
              value={formatRial(k.profit)}
              amber={k.profit < 0}
              href={drill("profit")}
            >
              <span className="block text-[11.5px] text-muted-foreground tabular-nums">
                سهم کلینیک {formatRial(k.clinicShare)} · مواد {formatRial(k.materials)} · سهم ارائه‌دهنده‌ها{" "}
                {formatRial(k.providerShares)}
              </span>
              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                کار تأییدشده را می‌شمارد؛ اگر هنوز گرفته نشده باشد از دریافتی بزرگ‌تر می‌شود. بدون اجارهٔ قرارداد.
              </span>
            </KpiCard>
            <KpiCard
              label="طلب از بیماران"
              value={formatRial(k.patientReceivables ?? 0)}
              amber={(k.patientReceivables ?? 0) > 0}
              href={drill("receivables")}
            >
              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                خدمت {formatRial(k.serviceOutstanding ?? 0)} · دوره {formatRial(k.packageOutstanding ?? 0)}
              </span>
            </KpiCard>
            <KpiCard
              label="اشغال ظرفیت"
              value={k.occupancy === null ? "—" : pct(k.occupancy)}
              href={drill("occupancy")}
            >
              {k.occupancy === null ? (
                <span className="text-[11.5px] text-muted-foreground">نوبتی ثبت نشده</span>
              ) : (
                <ProgressBar ratio={k.occupancy} />
              )}
            </KpiCard>
            <KpiCard
              label="لغو و غیبت"
              value={k.lostRatio === null ? "—" : pct(k.lostRatio)}
              amber={k.lostRatio !== null && k.lostRatio > 0.1}
              href={drill("lost")}
            >
              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                {k.lostRatio === null
                  ? "نوبتی ثبت نشده"
                  : `${toPersianDigits(String(Math.round(k.lostRatio * k.appointments)))} از ${toPersianDigits(String(k.appointments))} نوبت`}
              </span>
            </KpiCard>
            <KpiCard label="مراجع بازگشتی" value={pct(k.returningRatio)} href={drill("returning")}>
              <span className="text-[11.5px] text-muted-foreground">
                نسبت مراجعی که بار دوم برگشته
              </span>
            </KpiCard>
          </div>

          <div className="grid gap-[14px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section className="rounded-2xl border bg-card px-5 py-[18px]">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-heading text-[13.5px] font-medium">
                  درآمد به تفکیک روز هفته
                </h2>
                <span className="text-[11.5px] text-muted-foreground">ریال</span>
              </div>
              <div className="mt-3.5">
                <WeekdayBars rows={data.weekdays} />
              </div>
            </section>
            <section className="rounded-2xl border bg-card px-5 py-[18px]">
              <h2 className="font-heading text-[13.5px] font-medium">سبد درمان‌ها</h2>
              <div className="mt-3.5">
                <TreatmentMix rows={data.mix} />
              </div>
            </section>
          </div>

          <section className="rounded-2xl border bg-card px-5 py-[18px]">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-heading text-[13.5px] font-medium">اشغال ظرفیت — روز × شیفت</h2>
              <span className="text-[11.5px] text-muted-foreground">تیره‌تر یعنی پرتر</span>
            </div>
            <div className="mt-3.5">
              <OccupancyHeatmap rows={data.heatmap} reference={data.reference} />
            </div>
            <p className="mt-3 border-t pt-3 text-[11.5px] text-muted-foreground">
              خانهٔ کهربایی یعنی زیر نیمهٔ مخرج نمایشی (
              {toPersianDigits(String(data.reference))} نوبت در هر شیفت) پر شده است.
            </p>
          </section>

          {/* جزئیات فروش (v1.80): چه خدمتی چند بار و چقدر؛ فروش دوره‌ها؛ روزبه‌روز */}
          <SalesDetail sales={data.sales} revenue={k.revenue} rangeQs={rangeQs} />

          {/* جدول پزشکان `7a`: آواتار ۲۶، ستون‌های عددی ۱۲٫۵، درصدِ بد کهربایی.
              «اشغال شیفت» طرح داده‌اش را ندارد (شیفت‌های کارکردهٔ هر پزشک در
              پاسخ نیست)، پس جایش سهم درآمد نشسته که همان‌قدر مقایسه‌ای است */}
          <section className="rounded-2xl border bg-card px-5 py-[18px]">
            <h2 className="font-heading text-[13.5px] font-medium">پزشک‌ها</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-start">
                <thead>
                  <tr className="text-[11px] text-muted-foreground">
                    {["پزشک", "نوبت", "ناخالص", "تخفیف", "خالص", "لغو", "سهم درآمد"].map((h) => (
                      <th key={h} scope="col" className="pb-2 text-start font-normal">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-[12.5px]">
                  {data.providers.map((p) => {
                    const share = k.revenue > 0 ? p.net / k.revenue : 0
                    const lost = p.appointments > 0 ? p.canceled / p.appointments : 0
                    return (
                      <tr key={p.id} className="border-t">
                        <th scope="row" className="w-[15rem] py-[11px] text-start font-normal">
                          <Link
                            href={`/manager/drilldown/provider/${p.id}?${rangeQs}`}
                            className="flex items-center gap-[9px] rounded-[8px] font-normal text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <span className="flex size-[26px] flex-none items-center justify-center rounded-full bg-muted text-[11px] font-medium text-secondary-foreground">
                              {p.name.slice(0, 1)}
                            </span>
                            {p.name}
                          </Link>
                        </th>
                        <td className="tabular-nums">{toPersianDigits(String(p.appointments))}</td>
                        <td className="tabular-nums">{formatRial(p.gross)}</td>
                        <td className="tabular-nums">{formatRial(p.discount)}</td>
                        <td className="tabular-nums">{formatRial(p.net)}</td>
                        <td className={`tabular-nums ${lost > 0.1 ? "text-status-booked-fg" : ""}`}>
                          {pct(lost)}
                        </td>
                        <td className="tabular-nums">{pct(share)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      </div>
    </div>
  )
}
