"use client"

import * as React from "react"
import Link from "next/link"
import { ClipboardList } from "lucide-react"

import { apiFetch } from "@/components/fetcher"
import { EmptyState, PageHeader, Skeleton } from "@/components/design-bits"
import { formatRial } from "@/components/money"
import { Button } from "@/components/ui/button"
import { formatJalali, formatJalaliLong } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import type { DrilldownMetric } from "@/lib/manager-dashboard-drilldown"
import { visitHref } from "@/lib/visit"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"

type DrilldownRow = {
  id: string
  patientId: string | null
  patientName: string | null
  patientCode: string | null
  patientPhone?: string | null
  serviceName: string | null
  providerName: string | null
  at: string
  amount: number
  total?: number
  paid?: number
  remaining?: number
  kind?: "appointment" | "walk_in" | "package"
  appointmentId?: string | null
  method: string | null
  status: string | null
  note: string | null
}

type DrilldownResponse = {
  metric: DrilldownMetric
  title: string
  subtitle: string | null
  days: number
  fromIso: string
  toIsoInclusive: string
  summary: Record<string, number | string | null>
  rows: DrilldownRow[]
  total: number
  page: number
  pageSize: number
}

const STATUS_FA: Record<string, string> = {
  booked: "رزرو",
  confirmed: "تأیید",
  arrived: "رسیده",
  in_visit: "داخل",
  done: "انجام‌شده",
  canceled: "لغو",
  no_show: "غیبت",
}

function rangeQuery(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
  const out = new URLSearchParams()
  if (params.get("from") && params.get("to")) {
    out.set("from", params.get("from")!)
    out.set("to", params.get("to")!)
  } else if (params.get("days")) {
    out.set("days", params.get("days")!)
  } else {
    out.set("days", "7")
  }
  return out.toString()
}

export function DrilldownView({
  metric,
  serviceId,
  providerId,
  searchParams,
}: {
  metric: DrilldownMetric
  serviceId?: string
  providerId?: string
  searchParams: string
}) {
  const range = rangeQuery(searchParams)
  const [page, setPage] = React.useState(1)
  const [data, setData] = React.useState<DrilldownResponse | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const wanted = React.useMemo(
    () => ({ metric, serviceId: serviceId ?? null, providerId: providerId ?? null, range, page }),
    [metric, serviceId, providerId, range, page],
  )
  const [applied, setApplied] = React.useState<typeof wanted | null>(null)
  // Same stale pattern as manager-view: avoid setState synchronously inside the effect
  const stale =
    !applied ||
    applied.metric !== wanted.metric ||
    applied.serviceId !== wanted.serviceId ||
    applied.providerId !== wanted.providerId ||
    applied.range !== wanted.range ||
    applied.page !== wanted.page
  const loading = stale
  const showError = error !== null && stale
  const isReceivables = metric === "receivables"

  React.useEffect(() => {
    let gone = false
    const q = new URLSearchParams(wanted.range)
    q.set("metric", wanted.metric)
    q.set("page", String(wanted.page))
    // Receivables returns the full unpaid list in one response (card total match).
    q.set("pageSize", isReceivables ? "100" : "50")
    if (wanted.serviceId) q.set("serviceId", wanted.serviceId)
    if (wanted.providerId) q.set("providerId", wanted.providerId)
    apiFetch<DrilldownResponse>(`/api/v1/manager-dashboard/drilldown?${q}`)
      .then((d) => {
        if (gone) return
        setData(d)
        setApplied(wanted)
        setError(null)
      })
      .catch((e: Error) => {
        if (!gone) setError(e.message)
      })
    return () => {
      gone = true
    }
  }, [wanted, retry, isReceivables])

  const eyebrow =
    data != null
      ? `${formatJalali(`${data.fromIso}T12:00:00+03:30`, "d MMMM yyyy")} تا ${formatJalaliLong(`${data.toIsoInclusive}T12:00:00+03:30`)}`
      : "جزئیات داشبورد"

  const showAmount =
    metric === "revenue" ||
    metric === "received" ||
    metric === "profit" ||
    metric === "service" ||
    metric === "provider" ||
    metric === "packages"

  const pages = data && !isReceivables ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <div className="flex min-w-0 flex-col">
      <PageHeader eyebrow={eyebrow} title={data?.subtitle ? `${data.title} · ${data.subtitle}` : data?.title ?? "جزئیات"}>
        <Button asChild variant="outline">
          <Link href="/">بازگشت به داشبورد</Link>
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        {error && !showError && (
          <p role="alert" className="text-[12px] text-destructive">
            {error}؛ اطلاعات نمایش‌داده‌شده قبلی است.
          </p>
        )}

        {showError ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center">
            <p className="text-[13.5px] font-medium">جزئیات بارگذاری نشد</p>
            <p className="max-w-md text-[12px] text-muted-foreground">{error}</p>
            <button
              type="button"
              onClick={() => setRetry((n) => n + 1)}
              className="rounded-[11px] border border-primary px-[15px] py-[9px] text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent max-md:min-h-[44px]"
            >
              تلاش دوباره
            </button>
          </div>
        ) : loading && !data ? (
          <Skeleton className="h-64" />
        ) : data ? (
          <>
            <Summary metric={metric} summary={data.summary} />
            <p role="status" className="text-[11.5px] text-muted-foreground">
              {toPersianDigits(String(data.total))} ردیف
              {loading ? " — در حال به‌روزرسانی…" : ""}
            </p>
            {data.rows.length === 0 ? (
              <EmptyState icon={ClipboardList} action={{ label: "بازگشت به داشبورد", href: "/" }}>
                در این بازه ردیفی برای این شاخص نیست
              </EmptyState>
            ) : isReceivables ? (
              <ReceivablesTable rows={data.rows} summary={data.summary} />
            ) : (
              <div className="overflow-x-auto rounded-2xl border bg-card">
                <table className="w-full min-w-[36rem] text-start">
                  <thead>
                    <tr className="border-b text-[11px] text-muted-foreground">
                      <th scope="col" className="px-4 py-3 font-normal">
                        مراجع
                      </th>
                      <th scope="col" className="px-4 py-3 font-normal">
                        {metric === "profit" ? "ارائه‌دهنده" : "خدمت / توضیح"}
                      </th>
                      <th scope="col" className="px-4 py-3 font-normal">
                        تاریخ
                      </th>
                      {showAmount && (
                        <th scope="col" className="px-4 py-3 font-normal">
                          مبلغ
                        </th>
                      )}
                      <th scope="col" className="px-4 py-3 font-normal">
                        جزئیات
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-[12.5px]">
                    {data.rows.map((row) => (
                      <tr key={row.id} className="border-t">
                        <td className="px-4 py-[11px]">
                          {row.patientId ? (
                            <Link
                              href={`/patients/${row.patientId}`}
                              className="font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              {row.patientName}
                              {row.patientCode ? (
                                <span className="ms-1 text-[11px] text-muted-foreground tabular-nums">
                                  {toPersianDigits(row.patientCode)}
                                </span>
                              ) : null}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">{row.providerName ?? "—"}</span>
                          )}
                        </td>
                        <td className="px-4 py-[11px]">
                          {metric === "profit"
                            ? row.providerName
                            : row.serviceName ?? row.note ?? "—"}
                        </td>
                        <td className="px-4 py-[11px] tabular-nums">
                          {formatJalali(row.at, "EEEE d MMMM · HH:mm")}
                        </td>
                        {showAmount && (
                          <td className="px-4 py-[11px] tabular-nums">{formatRial(row.amount)}</td>
                        )}
                        <td className="px-4 py-[11px] text-muted-foreground">
                          {[
                            row.providerName && metric !== "profit" ? row.providerName : null,
                            row.method
                              ? PAYMENT_METHOD_LABEL[row.method as keyof typeof PAYMENT_METHOD_LABEL] ?? row.method
                              : null,
                            row.status ? STATUS_FA[row.status] ?? row.status : null,
                            metric === "profit" || (!row.serviceName && row.note) ? row.note : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pages > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  قبلی
                </Button>
                <span className="text-[12px] tabular-nums text-muted-foreground">
                  صفحه {toPersianDigits(String(page))} از {toPersianDigits(String(pages))}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page >= pages || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  بعدی
                </Button>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}

function ReceivablesTable({
  rows,
  summary,
}: {
  rows: DrilldownRow[]
  summary: Record<string, number | string | null>
}) {
  const totalRemaining =
    typeof summary.patientReceivables === "number"
      ? summary.patientReceivables
      : rows.reduce((s, r) => s + (r.remaining ?? r.amount), 0)
  const totalBilled = rows.reduce((s, r) => s + (r.total ?? 0), 0)
  const totalPaid = rows.reduce((s, r) => s + (r.paid ?? 0), 0)

  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full min-w-[48rem] text-start">
        <thead>
          <tr className="border-b text-[11px] text-muted-foreground">
            <th scope="col" className="px-4 py-3 font-normal">
              مراجع
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              تلفن
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              خدمت / دوره
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              ارائه‌دهنده
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              تاریخ
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              مبلغ
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              پرداخت‌شده
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              مانده
            </th>
          </tr>
        </thead>
        <tbody className="text-[12.5px]">
          {rows.map((row) => {
            const patientHref = row.patientId ? `/patients/${row.patientId}` : null
            const visitLink =
              row.appointmentId != null ? visitHref(row.appointmentId, row.at) : null
            return (
              <tr key={`${row.kind ?? "row"}-${row.id}`} className="border-t">
                <td className="px-4 py-[11px]">
                  {patientHref ? (
                    <Link
                      href={patientHref}
                      className="font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {row.patientName}
                      {row.patientCode ? (
                        <span className="ms-1 text-[11px] text-muted-foreground tabular-nums">
                          {toPersianDigits(row.patientCode)}
                        </span>
                      ) : null}
                    </Link>
                  ) : (
                    <span>{row.patientName ?? "—"}</span>
                  )}
                  {visitLink ? (
                    <Link
                      href={visitLink}
                      className="mt-0.5 block text-[11px] text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      پروندهٔ نوبت
                    </Link>
                  ) : null}
                </td>
                <td className="px-4 py-[11px] tabular-nums" dir="ltr">
                  {row.patientPhone ?? "—"}
                </td>
                <td className="px-4 py-[11px]">
                  {row.serviceName ?? "—"}
                  {row.note ? (
                    <span className="ms-1 text-[11px] text-muted-foreground">{row.note}</span>
                  ) : null}
                </td>
                <td className="px-4 py-[11px]">{row.providerName ?? "—"}</td>
                <td className="px-4 py-[11px] tabular-nums">
                  {formatJalali(row.at, "EEEE d MMMM · HH:mm")}
                </td>
                <td className="px-4 py-[11px] tabular-nums">{formatRial(row.total ?? 0)}</td>
                <td className="px-4 py-[11px] tabular-nums">{formatRial(row.paid ?? 0)}</td>
                <td className="px-4 py-[11px] tabular-nums font-medium">
                  {formatRial(row.remaining ?? row.amount)}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t bg-muted/40 text-[12.5px] font-medium">
            <td className="px-4 py-3" colSpan={5}>
              جمع (برابر کارت طلب از بیماران)
            </td>
            <td className="px-4 py-3 tabular-nums">{formatRial(totalBilled)}</td>
            <td className="px-4 py-3 tabular-nums">{formatRial(totalPaid)}</td>
            <td className="px-4 py-3 tabular-nums">{formatRial(totalRemaining)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function Summary({
  metric,
  summary,
}: {
  metric: DrilldownMetric
  summary: Record<string, number | string | null>
}) {
  const items: { label: string; value: string }[] = []
  if (metric === "revenue") {
    if (typeof summary.revenue === "number") items.push({ label: "درآمد کل", value: formatRial(summary.revenue) })
    if (typeof summary.gross === "number") items.push({ label: "ناخالص خدمت‌ها", value: formatRial(summary.gross) })
    if (typeof summary.discount === "number") items.push({ label: "تخفیف", value: formatRial(summary.discount) })
    if (typeof summary.net === "number") items.push({ label: "خالص خدمت‌ها", value: formatRial(summary.net) })
    if (typeof summary.packageNet === "number") items.push({ label: "دوره‌ها", value: formatRial(summary.packageNet) })
  } else if (metric === "received") {
    if (typeof summary.received === "number") items.push({ label: "دریافتی", value: formatRial(summary.received) })
    if (typeof summary.pos === "number") items.push({ label: "کارت‌خوان", value: formatRial(summary.pos) })
    if (typeof summary.transfer === "number") items.push({ label: "کارت‌به‌کارت", value: formatRial(summary.transfer) })
    if (typeof summary.cash === "number") items.push({ label: "نقدی", value: formatRial(summary.cash) })
  } else if (metric === "profit") {
    if (typeof summary.profit === "number")
      items.push({ label: "سود تعهدی (کار انجام‌شده)", value: formatRial(summary.profit) })
    if (typeof summary.clinicShare === "number")
      items.push({ label: "سهم کلینیک", value: formatRial(summary.clinicShare) })
    if (typeof summary.materials === "number")
      items.push({ label: "مواد", value: formatRial(summary.materials) })
    if (typeof summary.providerShares === "number")
      items.push({ label: "سهم ارائه‌دهنده‌ها", value: formatRial(summary.providerShares) })
  } else if (metric === "receivables") {
    if (typeof summary.patientReceivables === "number")
      items.push({ label: "طلب از بیماران", value: formatRial(summary.patientReceivables) })
    if (typeof summary.serviceOutstanding === "number")
      items.push({ label: "مانده خدمت", value: formatRial(summary.serviceOutstanding) })
    if (typeof summary.packageOutstanding === "number")
      items.push({ label: "مانده دوره", value: formatRial(summary.packageOutstanding) })
  } else if (metric === "service" || metric === "provider" || metric === "packages") {
    if (typeof summary.gross === "number") items.push({ label: "ناخالص", value: formatRial(summary.gross) })
    if (typeof summary.discount === "number") items.push({ label: "تخفیف", value: formatRial(summary.discount) })
    if (typeof summary.net === "number") items.push({ label: "خالص", value: formatRial(summary.net) })
    if (typeof summary.records === "number")
      items.push({ label: "تعداد", value: toPersianDigits(String(summary.records)) })
    if (typeof summary.appointments === "number")
      items.push({ label: "نوبت", value: toPersianDigits(String(summary.appointments)) })
  } else if (metric === "occupancy" || metric === "lost") {
    if (typeof summary.appointments === "number")
      items.push({ label: "نوبت", value: toPersianDigits(String(summary.appointments)) })
  } else if (metric === "returning") {
    if (typeof summary.patients === "number")
      items.push({ label: "مراجع", value: toPersianDigits(String(summary.patients)) })
  }
  if (items.length === 0) return null
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-2xl border bg-card px-[17px] py-4">
          <div className="text-[11.5px] text-muted-foreground">{item.label}</div>
          <div className="mt-1 truncate font-heading text-[20px] font-semibold tabular-nums">{item.value}</div>
        </div>
      ))}
    </div>
  )
}
