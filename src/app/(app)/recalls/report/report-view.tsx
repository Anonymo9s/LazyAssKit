"use client"

import * as React from "react"
import Link from "next/link"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { formatJalali, formatTehranTime, toIsoDateOnly } from "@/lib/date"
import type { RecallManagementReport, RecallReportMetrics } from "@/lib/recall-report"

const number = (value: number) => new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 }).format(value)
const rate = (value: number | null) => value === null ? "—" : `${number(value * 100)}٪`
const delay = (value: number | null) => value === null ? "—" : `${number(value)} روز`
const reportDate = (instant: string | Date) => formatJalali(instant)

export function RecallReportView() {
  const [from, setFrom] = React.useState<Date | null>(null)
  const [to, setTo] = React.useState<Date | null>(null)
  const [query, setQuery] = React.useState("")
  const [revision, setRevision] = React.useState(0)
  const [data, setData] = React.useState<RecallManagementReport | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let dropped = false
    apiFetch<RecallManagementReport>(`/api/v1/reports/recalls/management${query}`)
      .then((result) => {
        if (dropped) return
        setData(result)
        setError(null)
      })
      .catch((cause: Error) => {
        if (!dropped) setError(cause.message)
      })
      .finally(() => { if (!dropped) setLoading(false) })
    return () => { dropped = true }
  }, [query, revision])

  const refresh = () => {
    if (!!from !== !!to) { setError("ابتدا و انتهای بازه را با هم انتخاب کنید"); return }
    setLoading(true)
    setQuery(from && to ? `?${new URLSearchParams({ from: toIsoDateOnly(from), to: toIsoDateOnly(to) })}` : "")
    setRevision((value) => value + 1)
  }

  return (
    <div className="min-w-0">
      <PageHeader title="گزارش پیگیری" eyebrow="ویژهٔ مدیریت">
        <Button asChild variant="outline"><Link href="/recalls">بازگشت به پیگیری‌ها</Link></Button>
      </PageHeader>
      <div className="space-y-5 p-4 sm:p-6">
        <section className="space-y-3 rounded-2xl border bg-card p-4">
          <p className="text-sm font-medium">وضعیت فعلی پیگیری‌های دارای سررسید در بازه</p>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-2"><Label htmlFor="report-from">از تاریخ</Label>
              <JalaliDatePicker id="report-from" value={from} onChange={setFrom} disabled={loading} /></div>
            <div className="space-y-2"><Label htmlFor="report-to">تا تاریخ (شامل این روز)</Label>
              <JalaliDatePicker id="report-to" value={to} onChange={setTo} disabled={loading} /></div>
            <Button onClick={refresh} disabled={loading}>{loading ? "در حال دریافت…" : "دریافت گزارش"}</Button>
          </div>
          <p className="text-xs text-muted-foreground">بدون انتخاب تاریخ: ماه شمسی جاری. حداکثر بازه ۳۶۶ روز است.</p>
        </section>
        {error && <div role="alert" className="rounded-xl border border-destructive p-3 text-sm text-destructive">
          {error}{data ? " — اعداد زیر مربوط به آخرین دریافت موفق‌اند." : ""}
          <Button variant="outline" className="ms-2" onClick={refresh} disabled={loading}>تلاش دوباره</Button>
        </div>}
        {data && <>
          <p role="status" className="text-xs text-muted-foreground">
            سررسید از {reportDate(data.from)} تا {reportDate(new Date(Date.parse(data.to) - 1))}؛
            محاسبه در {reportDate(data.asOf)} ساعت {formatTehranTime(data.asOf)}
            {loading ? " — در حال به‌روزرسانی؛ اعداد قبلی نمایش داده می‌شوند." : ""}
          </p>
          <Metrics metrics={data.total} />
          {data.total.total === 0 && <p className="rounded-xl border p-4 text-sm">پیگیری‌ای با سررسید در این بازه وجود ندارد.</p>}
          <Breakdown title="به تفکیک مسئول فعلی" rows={data.byAssignee} unassigned="بدون مسئول" />
          <Breakdown title="به تفکیک لاین مالک فعلی پرونده" rows={data.byLine} unassigned="بدون لاین مالک" />
        </>}
        <section className="space-y-2 rounded-xl bg-muted/50 p-4 text-xs leading-6 text-muted-foreground">
          <p>نرخ تبدیل = تعداد پیگیری‌های نوبت‌گرفته ÷ کل پیگیری‌های این بازه، شامل موارد باز، موکول و منصرف. باز شامل موکول‌شده‌ها نیز هست.</p>
          <p>تلاش تماس، مجموع رویدادهای ثبت‌شدهٔ تماس، پیامک و واتساپ در تمام سابقهٔ همین پیگیری‌ها تا زمان محاسبه است؛ نه فقط تماس‌های انجام‌شده در بازهٔ انتخابی. رویداد پیامک شامل ثبت دستی و ارسال پذیرفته‌شدهٔ سرویس است و تحویل به گوشی را تضمین نمی‌کند.</p>
          <p>میانگین تأخیر فقط برای پیگیری‌های بازِ عقب‌افتاده، نسبت به سررسید فعلی محاسبه می‌شود. تعویق، سررسید را تغییر می‌دهد؛ این عدد تأخیر از سررسید اولیه نیست.</p>
          <p>تفکیک‌ها بر اساس مسئول و لاین مالک فعلی‌اند، نه مسئول زمان تماس. در نبود نمونه، نرخ و تأخیر «—» هستند. تماس‌های پذیرش در این گزارش نیستند.</p>
        </section>
      </div>
    </div>
  )
}

function Metrics({ metrics: m }: { metrics: RecallReportMetrics }) {
  const items = [
    ["کل پیگیری", number(m.total)], ["نوبت‌گرفته", number(m.booked)],
    ["نرخ تبدیل", rate(m.conversionRate)], ["باز / موکول", number(m.open)],
    ["منصرف", number(m.dismissed)], ["عقب‌افتاده", number(m.overdueCount)],
    ["میانگین تأخیر عقب‌افتاده‌ها", delay(m.meanOverdueDays)],
    ["تلاش‌های تماس", number(m.totalAttempts)],
  ]
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map(([label, value]) =>
    <div key={label} className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-xl font-semibold tabular-nums">{value}</p></div>
  )}</div>
}

function Breakdown({ title, rows, unassigned }: {
  title: string; rows: RecallManagementReport["byAssignee"]; unassigned: string
}) {
  return <section className="space-y-3"><h2 className="text-sm font-semibold">{title}</h2>
    {rows.length === 0 ? <p className="text-xs text-muted-foreground">داده‌ای نیست.</p> :
      <div className="grid gap-3 lg:grid-cols-2">{rows.map(({ id, name, metrics: m }) =>
        <article key={id ?? "unassigned"} className="min-w-0 rounded-xl border bg-card p-4">
          <h3 className="break-words text-sm font-medium">{name ?? unassigned}</h3>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            {[
              ["کل", number(m.total)], ["نرخ تبدیل", rate(m.conversionRate)],
              ["نوبت‌گرفته", number(m.booked)], ["باز / موکول", number(m.open)],
              ["منصرف", number(m.dismissed)], ["عقب‌افتاده", number(m.overdueCount)],
              ["میانگین تأخیر", delay(m.meanOverdueDays)], ["تلاش‌ها", number(m.totalAttempts)],
              ["تماس تلفنی", number(m.callAttempts)], ["پیامک ثبت‌شده", number(m.smsAttempts)],
              ["واتساپ", number(m.whatsappAttempts)],
            ].map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-1"><dt className="text-muted-foreground">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}
          </dl>
        </article>
      )}</div>}
  </section>
}
