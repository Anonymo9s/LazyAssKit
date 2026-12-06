"use client"

/**
 * داشبورد بازاریابی — فقط جذب، کمپین، منبع و سرد شدن سرنخ.
 * عملیات کلینیک (درآمد/اشغال/صندوق) در `/` است.
 */
import * as React from "react"
import Link from "next/link"
import { Megaphone, Percent, PhoneCall, Target, TrendingUp, UserPlus, Users, Wallet } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { apiFetch } from "@/components/fetcher"
import {
  DeltaPill,
  EmptyState,
  RevenueChart,
  Skeleton,
  StatusPill,
  type SeriesPoint,
} from "@/components/design-bits"
import { formatAmount, formatRial } from "@/components/money"
import { formatJalali, formatJalaliLong, tehranIsoDate } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import {
  CampaignDialog,
  CHANNEL_LABEL,
  type CampaignRef,
  type Channel,
} from "../marketing/campaign-dialog"
import { pct } from "../marketing/lead-labels"
import { Mix, SourceMix, type SourceRow } from "../marketing/marketing-charts"

type Mkt = {
  days: number
  kpis: {
    won: number
    prevWon: number
    openCalls: number
    revenue: number
    prevRevenue: number
    cost: number
    prevCost: number
    campaignWon: number
    campaignRevenue: number
    cac: number | null
    roi: number | null
  }
  series: SeriesPoint[]
  campaignTotal: number
  sources: SourceRow[]
  lostReasons: { reason: string; count: number }[]
  campaigns: {
    id: string
    name: string
    channel: Channel
    startsAt: string
    endsAt: string | null
    active: boolean
    cost: number
    leads: number
    won: number
    revenue: number
    responseRate: number | null
    cac: number | null
    roi: number | null
    ctaCode?: string | null
  }[]
}

type SmsStats = { queued: number; sending: number; sent: number; failed: number; replies: number }
type Spend = { campaignId: string; messages: number; parts: number; cost: number | null }

const RANGES = [7, 30, 90]
const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))
const smallPct = (v: number) => (v > 0 && v < 0.01 ? "کمتر از ۱٪" : pct(v))
const running = (c: { active: boolean; endsAt: string | null }) =>
  c.active && (!c.endsAt || tehranIsoDate(c.endsAt) >= tehranIsoDate(new Date()))

export function BasiratView() {
  const [days, setDays] = React.useState(7)
  const [mkt, setMkt] = React.useState<Mkt | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<CampaignRef | null>(null)
  const [smsById, setSmsById] = React.useState<Record<string, SmsStats>>({})
  const [spendById, setSpendById] = React.useState<Record<string, Spend>>({})

  const stale = !mkt || mkt.days !== days
  const showError = error !== null && stale

  // نقشهٔ آمار با خودِ داشبورد عوض می‌شود؛ خالی‌کردن داخل effect همگام ممنوع است.
  const [statsFor, setStatsFor] = React.useState(mkt)
  if (mkt !== statsFor) {
    setStatsFor(mkt)
    if (!mkt?.campaigns.length) {
      setSmsById({})
      setSpendById({})
    }
  }

  React.useEffect(() => {
    let dropped = false
    apiFetch<Mkt>(`/api/v1/marketing-dashboard?days=${days}`)
      .then((d) => {
        if (dropped) return
        setMkt(d)
        setError(null)
      })
      .catch((e: Error) => !dropped && setError(e.message))
    return () => {
      dropped = true
    }
  }, [days, retry])

  React.useEffect(() => {
    if (!mkt?.campaigns.length) return
    let dropped = false
    void Promise.all(
      mkt.campaigns
        .filter((c) => c.channel === "sms")
        .map(async (c) => {
          try {
            return [c.id, await apiFetch<SmsStats>(`/api/v1/campaigns/${c.id}/sms-stats`)] as const
          } catch {
            return null
          }
        }),
    ).then((entries) => {
      if (dropped) return
      const map: Record<string, SmsStats> = {}
      for (const e of entries) if (e) map[e[0]] = e[1]
      setSmsById(map)
    })
    apiFetch<{ byCampaign: Spend[] }>("/api/v1/sms/cost")
      .then((c) => {
        if (dropped) return
        const map: Record<string, Spend> = {}
        for (const row of c.byCampaign ?? []) map[row.campaignId] = row
        setSpendById(map)
      })
      .catch(() => {})
    return () => {
      dropped = true
    }
  }, [mkt])

  const range = React.useMemo(() => {
    const end = new Date()
    const start = new Date(end.getTime() - (days - 1) * 86_400_000)
    return `${formatJalali(start, "d MMMM")} تا ${formatJalaliLong(end)}`
  }, [days])

  const k = mkt?.kpis
  const insights = React.useMemo(() => {
    if (!k) return []
    const out: { tone: "good" | "warn" | "bad"; title: string; detail: string; href?: string; action?: string }[] = []
    if (k.openCalls > 0) {
      out.push({
        tone: k.openCalls >= 10 ? "bad" : "warn",
        title: `${fa(k.openCalls)} نفر منتظر تماس‌اند`,
        detail: "صف تماس منشی خالی نیست — تبدیل سرنخ بدون تماس جلو نمی‌رود.",
        href: "/recalls",
        action: "پیگیری‌ها",
      })
    }
    if (k.cac !== null && k.cost > 0 && k.cac > 5_000_000) {
      out.push({
        tone: "warn",
        title: "هزینهٔ جذب بالاست",
        detail: `CAC حدود ${formatRial(Math.round(k.cac))} — متن، مخاطب یا کانال را در SMS Marketing بررسی کنید.`,
        href: "/sms-marketing",
        action: "SMS Marketing",
      })
    }
    if (k.won > 0 && k.prevWon > 0 && k.won < k.prevWon * 0.7) {
      out.push({
        tone: "bad",
        title: "بیمار جدید نسبت به بازهٔ قبل افت کرده",
        detail: `الان ${fa(k.won)} نوبت اول؛ بازهٔ قبل ${fa(k.prevWon)}. منبع جذب و کمپین‌های فعال را ببینید.`,
      })
    }
    if (k.roi !== null && k.roi >= 0) {
      out.push({
        tone: "good",
        title: `بازگشت سرمایهٔ کمپین‌ها ${pct(k.roi)}`,
        detail: `درآمد منتسب کمپینی ${formatRial(k.campaignRevenue)} در برابر هزینهٔ ثبت‌شده.`,
      })
    }
    if (mkt && mkt.lostReasons[0]) {
      out.push({
        tone: "warn",
        title: `بیشترین دلیل سرد شدن: ${mkt.lostReasons[0].reason}`,
        detail: `${fa(mkt.lostReasons[0].count)} سرنخ با این دلیل — روی پیام و پیشنهاد کمپین اثر بگذارید.`,
      })
    }
    return out.slice(0, 4)
  }, [k, mkt])

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b bg-card px-[26px] py-[22px]">
        <div>
          <div className="text-[12.5px] text-muted-foreground">{range}</div>
          <h1 className="mt-[3px] font-heading text-[25px] font-medium">داشبورد بازاریابی</h1>
          <p className="mt-1 max-w-xl text-[12px] text-muted-foreground">
            بیمار از کجا می‌آید، کمپین چقدر می‌ارزد، سرنخ کجا سرد می‌شود.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-[10px]">
          <div className="flex gap-[4px] rounded-[12px] bg-muted p-[4px]">
            {RANGES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={`rounded-[9px] px-[14px] py-[7px] text-[12px] transition-colors max-md:min-h-[44px] ${
                  days === d ? "bg-card font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {toPersianDigits(String(d))} روز
              </button>
            ))}
          </div>
        </div>
      </header>

      <CampaignDialog
        key={editing?.id ?? "closed"}
        open={dialogOpen}
        onOpenChange={(o) => {
          setDialogOpen(o)
          if (!o) setEditing(null)
        }}
        editing={editing}
        onSaved={() => setRetry((n) => n + 1)}
        showTrigger={false}
      />

      <div className="flex flex-col gap-[18px] px-[26px] py-5">
        {showError ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center">
            <p className="text-[13.5px] font-medium">داشبورد بارگذاری نشد</p>
            <p className="max-w-md text-[12px] text-muted-foreground">{error}</p>
            <button
              type="button"
              onClick={() => {
                setError(null)
                setRetry((n) => n + 1)
              }}
              className="rounded-[11px] border border-primary px-[15px] py-[9px] text-[12px] font-medium text-accent-foreground max-md:min-h-[44px]"
            >
              تلاش دوباره
            </button>
          </div>
        ) : stale || !mkt || !k ? (
          <Skeleton className="h-96" />
        ) : (
          <>
            {insights.length > 0 && (
              <section className="grid gap-3">
                {insights.map((ins) => (
                  <article
                    key={ins.title}
                    className="relative flex flex-wrap items-center gap-4 overflow-hidden rounded-2xl border bg-card px-5 py-4"
                  >
                    <span
                      className={`absolute inset-y-0 start-0 w-1 ${
                        ins.tone === "good"
                          ? "bg-status-done"
                          : ins.tone === "bad"
                            ? "bg-status-noshow"
                            : "bg-status-booked"
                      }`}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium">{ins.title}</p>
                      <p className="mt-1 text-[12px] text-muted-foreground">{ins.detail}</p>
                    </div>
                    {ins.href && ins.action && (
                      <Link
                        href={ins.href}
                        className="rounded-[11px] border px-4 py-2 text-[12px] font-medium max-md:min-h-[44px]"
                      >
                        {ins.action}
                      </Link>
                    )}
                  </article>
                ))}
              </section>
            )}

            <section className="space-y-3">
              <h2 className="text-[13px] font-medium text-muted-foreground">شاخص‌های جذب و کمپین</h2>
              <div className="grid gap-[14px] sm:grid-cols-2 xl:grid-cols-4">
                <Kpi
                  icon={UserPlus}
                  label="بیمار جدید"
                  value={fa(k.won)}
                  hint="اولین نوبت سرنخِ تبدیل‌شده در بازه"
                  delta={<DeltaPill current={k.won} previous={k.prevWon} />}
                />
                <Kpi icon={PhoneCall} label="در انتظار تماس" value={fa(k.openCalls)} hint="کل صف منشی، نه فقط این بازه" />
                <Kpi
                  icon={Megaphone}
                  label="هزینهٔ جذب (CAC)"
                  value={k.cac === null || k.cost === 0 ? "—" : formatRial(Math.round(k.cac))}
                  hint={k.cac === null ? "نوبت کمپینی در بازه نیست" : `${formatRial(k.cost)} هزینه ÷ نوبت‌گرفته‌های کمپین`}
                  compact
                />
                <Kpi
                  icon={TrendingUp}
                  label="درآمد منتسب"
                  value={formatRial(k.revenue)}
                  hint="خدمتِ انجام‌شده در بازه برای بیمار آمده از سرنخ"
                  delta={<DeltaPill current={k.revenue} previous={k.prevRevenue} />}
                  compact
                />
                <Kpi
                  icon={Percent}
                  label="بازگشت سرمایه (ROI)"
                  value={k.roi === null ? "—" : pct(k.roi)}
                  hint={
                    k.roi === null
                      ? "هزینهٔ کمپین در بازه نیست"
                      : `بعد از خدمت: درآمد ${formatRial(k.campaignRevenue)}`
                  }
                />
                <Kpi
                  icon={Wallet}
                  label="هزینهٔ کمپین بازه"
                  value={formatRial(k.cost)}
                  hint="کمپین‌هایی که در این بازه شروع شده‌اند"
                  delta={<DeltaPill current={k.cost} previous={k.prevCost} />}
                  compact
                />
                <Kpi
                  icon={Target}
                  label="کمپین در حال اجرا"
                  value={fa(mkt.campaigns.filter((c) => running(c)).length)}
                  hint={`از ${fa(mkt.campaigns.length)} کمپین هم‌پوشان بازه`}
                />
                <Kpi
                  icon={Users}
                  label="نوبت‌گرفته از کمپین"
                  value={fa(k.campaignWon)}
                  hint="سرنخ کمپینی با حداقل یک نوبت — مخرج CAC"
                />
              </div>
            </section>

            <div className="rounded-2xl border bg-card px-5 py-[18px]">
              <div className="text-[13.5px] font-medium">روند اولین نوبت از سرنخ</div>
              <p className="mt-1 text-[11px] text-muted-foreground">پروندهٔ تازهٔ بازاریابی · روز تهران</p>
              <div className="mt-3">
                <RevenueChart points={mkt.series} label="روند بیمار جدید" />
              </div>
            </div>

            <div className="grid gap-[14px] lg:grid-cols-2">
              <section className="rounded-2xl border bg-card px-5 py-[18px]">
                <h2 className="font-heading text-[13.5px] font-medium">بیمار جدید از کجا می‌آید</h2>
                <div className="mt-3.5">
                  <SourceMix rows={mkt.sources} />
                </div>
              </section>
              <section className="rounded-2xl border bg-card px-5 py-[18px]">
                <h2 className="font-heading text-[13.5px] font-medium">چرا سرنخ‌ها سرد می‌شوند</h2>
                <div className="mt-3.5">
                  <Mix
                    rows={mkt.lostReasons.map((r) => ({ key: r.reason, label: r.reason, n: r.count }))}
                    unit="سرنخ"
                    empty="هنوز سرنخی با دلیل ثبت‌شده سرد نشده"
                  />
                </div>
              </section>
            </div>

            <section className="rounded-2xl border bg-card px-5 py-[18px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-heading text-[13.5px] font-medium">عملکرد کمپین‌ها</h2>
                <span className="text-[11.5px] text-muted-foreground">سرنخ، درآمد، قیف SMS، هزینه ماه</span>
              </div>
              {mkt.campaigns.length === 0 ? (
                <div className="mt-4">
                  <EmptyState icon={Megaphone}>کمپینی در این بازه نیست</EmptyState>
                </div>
              ) : (
                <div className="mt-3.5 grid gap-[14px] md:grid-cols-2 xl:grid-cols-3">
                  {mkt.campaigns.map((c) => {
                    const sms = smsById[c.id]
                    const spend = spendById[c.id]
                    return (
                      <article key={c.id} className="rounded-[14px] bg-muted p-[14px]">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-medium">{c.name}</div>
                            <div className="mt-1 text-[11px] text-muted-foreground">
                              {CHANNEL_LABEL[c.channel]} · از {formatJalali(c.startsAt)}
                              {c.ctaCode ? ` · CTA ${toPersianDigits(c.ctaCode)}` : ""}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <StatusPill tone={running(c) ? "green" : "gray"}>
                              {running(c) ? "در حال اجرا" : "پایان"}
                            </StatusPill>
                            <button
                              type="button"
                              className="rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:bg-card"
                              onClick={() => {
                                setEditing({
                                  id: c.id,
                                  name: c.name,
                                  channel: c.channel,
                                  startsAt: c.startsAt,
                                  endsAt: c.endsAt,
                                  cost: c.cost,
                                  audienceSize: null,
                                  note: null,
                                  ctaCode: c.ctaCode ?? null,
                                })
                                setDialogOpen(true)
                              }}
                            >
                              ویرایش
                            </button>
                          </div>
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-y-1.5 text-[11.5px]">
                          <dt className="text-muted-foreground">سرنخ</dt>
                          <dd className="text-end tabular-nums">
                            {fa(c.leads)}
                            {c.responseRate !== null && (
                              <span className="text-muted-foreground"> ({smallPct(c.responseRate)})</span>
                            )}
                          </dd>
                          <dt className="text-muted-foreground">نوبت‌گرفته</dt>
                          <dd className="text-end tabular-nums">{fa(c.won)}</dd>
                          <dt className="text-muted-foreground">درآمد خدمت</dt>
                          <dd className="text-end tabular-nums">{formatAmount(c.revenue)}</dd>
                          <dt className="text-muted-foreground">CAC</dt>
                          <dd className="text-end tabular-nums">
                            {c.cac === null ? "—" : formatAmount(Math.round(c.cac))}
                          </dd>
                          <dt className="text-muted-foreground">ROI</dt>
                          <dd className="text-end tabular-nums">{c.roi === null ? "—" : pct(c.roi)}</dd>
                          <dt className="text-muted-foreground">هزینه ثبت</dt>
                          <dd className="text-end tabular-nums">{formatAmount(c.cost)}</dd>
                        </dl>
                        {sms && (
                          <div className="mt-3 grid grid-cols-4 gap-1 border-t border-border/60 pt-3 text-center text-[11px]">
                            <div>
                              <div className="text-muted-foreground">صف</div>
                              <div className="font-medium">{fa(sms.queued)}</div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">ارسال</div>
                              <div className="font-medium">{fa(sms.sent)}</div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">ناموفق</div>
                              <div className="font-medium">{fa(sms.failed)}</div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">پاسخ</div>
                              <div className="font-medium">{fa(sms.replies)}</div>
                            </div>
                          </div>
                        )}
                        {spend && (
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            SMS ماه: {spend.cost === null ? "بدون قیمت قطعه" : formatRial(spend.cost)} ·{" "}
                            {fa(spend.parts)} قطعه
                          </p>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function Kpi({
  icon: Icon,
  label,
  value,
  hint,
  delta,
  compact,
}: {
  icon: LucideIcon
  label: string
  value: React.ReactNode
  hint?: string
  delta?: React.ReactNode
  compact?: boolean
}) {
  return (
    <div className="rounded-2xl border bg-card px-[17px] py-[15px]">
      <div className="flex h-[40px] items-center justify-between">
        <span className="flex size-[40px] items-center justify-center rounded-[12px] bg-primary/[0.12] text-accent-foreground">
          <Icon className="size-[18px]" strokeWidth={1.5} />
        </span>
        {delta}
      </div>
      <div className="mt-3 text-[12.5px] text-muted-foreground">{label}</div>
      <div className={`mt-1 font-semibold ${compact ? "text-[18px]" : "text-[29px]"}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  )
}
