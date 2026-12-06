"use client"

// تحلیل هر کمپین (Vision) + صف تحلیل برای Vishnu Keeper (بدون چت داخل کلینیک).
import * as React from "react"
import Link from "next/link"
import { Bot, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatAmount, formatRial } from "@/components/money"
import { StatusPill } from "@/components/design-bits"
import { useSession } from "@/components/session-context"
import { Button } from "@/components/ui/button"
import { formatJalali, tehranIsoDate } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { CHANNEL_LABEL, type Channel } from "../marketing/campaign-dialog"
import { pct } from "../marketing/lead-labels"

type CampaignCard = {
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
  keeperAnalysis?: string | null
  keeperAnalyzedAt?: string | null
}

type SmsStats = { queued: number; sending: number; sent: number; failed: number; replies: number }
type CostByCampaign = { campaignId: string; messages: number; parts: number; cost: number | null }
type AnalysisState = {
  open: { id: string; status: string } | null
  campaignAnalysis: string | null
  campaignAnalyzedAt: string | null
}

const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))
const smallPct = (v: number) => (v > 0 && v < 0.01 ? "کمتر از ۱٪" : pct(v))
const running = (c: { active: boolean; endsAt: string | null }) =>
  c.active && (!c.endsAt || tehranIsoDate(c.endsAt) >= tehranIsoDate(new Date()))

function keeperPrompt(c: CampaignCard, sms?: SmsStats, spend?: CostByCampaign): string {
  const lines = [
    `کمپین SMS «${c.name}» را تحلیل کن و بگو کجا ضعف دارد و چه تغییری در متن، مخاطب یا CTA پیشنهاد می‌دهی.`,
    `شناسه: ${c.id}`,
    c.ctaCode ? `کد CTA: ${c.ctaCode}` : "کد CTA: ندارد",
    `شروع: ${formatJalali(c.startsAt)}${c.endsAt ? ` · پایان: ${formatJalali(c.endsAt)}` : ""}`,
    `سرنخ: ${c.leads} · نوبت‌گرفته: ${c.won} · درآمد خدمت: ${c.revenue} ریال · هزینه ثبت: ${c.cost} ریال`,
    `CAC: ${c.cac === null ? "—" : Math.round(c.cac)} · ROI: ${c.roi === null ? "—" : pct(c.roi)}`,
  ]
  if (sms) {
    lines.push(`قیف SMS: صف ${sms.queued} · ارسال ${sms.sent} · ناموفق ${sms.failed} · پاسخ ${sms.replies}`)
  }
  if (spend) {
    lines.push(
      `هزینه SMS ماه جاری: ${spend.cost === null ? "قیمت قطعه ندارد" : `${spend.cost} ریال`} · ${spend.parts} قطعه`,
    )
  }
  lines.push("از ابزارهای خواندن سامانه استفاده کن اگر لازم است؛ پیشنهاد نوشتن/ارسال را بدون تأیید من اجرا نکن.")
  return lines.join("\n")
}

export function VisionPanel() {
  const { role } = useSession()
  const [campaigns, setCampaigns] = React.useState<CampaignCard[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const [smsById, setSmsById] = React.useState<Record<string, SmsStats>>({})
  const [spendById, setSpendById] = React.useState<Record<string, CostByCampaign>>({})
  const [analysisById, setAnalysisById] = React.useState<Record<string, AnalysisState>>({})
  const [busyId, setBusyId] = React.useState<string | null>(null)

  React.useEffect(() => {
    let dropped = false
    apiFetch<{ campaigns: CampaignCard[] }>("/api/v1/marketing-dashboard?days=90")
      .then(async (d) => {
        if (dropped) return
        setCampaigns(d.campaigns)
        setLoadError(null)
        const smsEntries = await Promise.all(
          d.campaigns
            .filter((c) => c.channel === "sms")
            .map(async (c) => {
              try {
                const s = await apiFetch<SmsStats>(`/api/v1/campaigns/${c.id}/sms-stats`)
                return [c.id, s] as const
              } catch {
                return null
              }
            }),
        )
        if (dropped) return
        const map: Record<string, SmsStats> = {}
        for (const e of smsEntries) if (e) map[e[0]] = e[1]
        setSmsById(map)

        if (role === "management") {
          const analysisEntries = await Promise.all(
            d.campaigns.map(async (c) => {
              try {
                const a = await apiFetch<AnalysisState>(`/api/v1/campaigns/${c.id}/analysis`)
                return [c.id, a] as const
              } catch {
                return null
              }
            }),
          )
          if (dropped) return
          const amap: Record<string, AnalysisState> = {}
          for (const e of analysisEntries) if (e) amap[e[0]] = e[1]
          setAnalysisById(amap)
        }
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setLoadError(e.message)
        setCampaigns(null)
      })

    apiFetch<{ byCampaign: CostByCampaign[] }>("/api/v1/sms/cost")
      .then((c) => {
        if (dropped) return
        const map: Record<string, CostByCampaign> = {}
        for (const row of c.byCampaign ?? []) map[row.campaignId] = row
        setSpendById(map)
      })
      .catch(() => {})

    return () => {
      dropped = true
    }
  }, [role, retry])

  async function requestAnalysis(c: CampaignCard) {
    if (role !== "management") {
      toast.error("تحلیل Keeper فقط برای مدیریت است")
      return
    }
    setBusyId(c.id)
    try {
      const prompt = keeperPrompt(c, smsById[c.id], spendById[c.id])
      const res = await apiFetch<{ job: { id: string; status: string }; created: boolean }>(
        `/api/v1/campaigns/${c.id}/analysis-jobs`,
        { method: "POST", body: { prompt } },
      )
      setAnalysisById((prev) => ({
        ...prev,
        [c.id]: {
          open: { id: res.job.id, status: res.job.status },
          campaignAnalysis: prev[c.id]?.campaignAnalysis ?? null,
          campaignAnalyzedAt: prev[c.id]?.campaignAnalyzedAt ?? null,
        },
      }))
      toast.success(res.created ? "کار تحلیل در صف Keeper قرار گرفت" : "همین کار تحلیل از قبل در صف است")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ثبت کار تحلیل نشد")
    } finally {
      setBusyId(null)
    }
  }

  if (loadError && !campaigns) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center">
        <p className="text-[13.5px] font-medium">تحلیل کمپین بارگذاری نشد</p>
        <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setLoadError(null)
            setCampaigns(null)
            setRetry((n) => n + 1)
          }}
        >
          تلاش دوباره
        </Button>
      </div>
    )
  }

  if (!campaigns) {
    return <p className="py-8 text-center text-xs text-muted-foreground">در حال خواندن تحلیل کمپین…</p>
  }

  if (campaigns.length === 0) {
    return (
      <p className="rounded-2xl border bg-card py-10 text-center text-xs text-muted-foreground">
        کمپینی برای تحلیل نیست. از ویزارد ارسال یک کمپین بسازید.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        تحلیل هر کمپین: نوبت، درآمد خدمت، قیف SMS، و CTA. دکمهٔ Keeper کار را برای Grok Bot در صف می‌گذارد؛
        ارسال پیامک خودکار نیست.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {campaigns.map((c) => {
          const sms = smsById[c.id]
          const spend = spendById[c.id]
          const analysis = analysisById[c.id]
          const openStatus = analysis?.open?.status
          return (
            <article key={c.id} className="rounded-2xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {CHANNEL_LABEL[c.channel]} · از {formatJalali(c.startsAt)}
                    {c.endsAt ? ` تا ${formatJalali(c.endsAt)}` : ""}
                    {c.ctaCode ? ` · CTA ${toPersianDigits(c.ctaCode)}` : ""}
                  </div>
                </div>
                <StatusPill tone={running(c) ? "green" : "gray"}>{running(c) ? "فعال" : "پایان"}</StatusPill>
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
                <dt className="text-muted-foreground">هزینه ثبت‌شده</dt>
                <dd className="text-end tabular-nums">{formatAmount(c.cost)}</dd>
                <dt className="text-muted-foreground">CAC</dt>
                <dd className="text-end tabular-nums">
                  {c.cac === null ? "—" : formatAmount(Math.round(c.cac))}
                </dd>
                <dt className="text-muted-foreground">ROI</dt>
                <dd className="text-end tabular-nums">{c.roi === null ? "—" : pct(c.roi)}</dd>
              </dl>

              {sms && (
                <div className="mt-3 grid grid-cols-4 gap-1 border-t pt-3 text-center text-[11px]">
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
                  هزینهٔ SMS ماه جاری:{" "}
                  {spend.cost === null ? "قیمت قطعه ندارد" : formatRial(spend.cost)} · {fa(spend.parts)} قطعه
                </p>
              )}

              {openStatus && (
                <p className="mt-2 text-[11px]">
                  وضعیت تحلیل:{" "}
                  <StatusPill tone={openStatus === "claimed" ? "amber" : "blue"}>
                    {openStatus === "claimed" ? "گرفته‌شده توسط Keeper" : "در صف Keeper"}
                  </StatusPill>
                </p>
              )}

              {(analysis?.campaignAnalysis || c.keeperAnalysis) && (
                <div className="mt-2 rounded-xl bg-muted/40 p-2 text-[11.5px] leading-5">
                  <div className="text-muted-foreground">
                    آخرین تحلیل
                    {(analysis?.campaignAnalyzedAt || c.keeperAnalyzedAt) &&
                      ` · ${formatJalali(analysis?.campaignAnalyzedAt || c.keeperAnalyzedAt!)}`}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{analysis?.campaignAnalysis || c.keeperAnalysis}</p>
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                {role === "management" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busyId === c.id}
                    onClick={() => void requestAnalysis(c)}
                  >
                    {busyId === c.id ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
                    {openStatus ? "تازه‌سازی صف تحلیل" : "تحلیل Keeper"}
                  </Button>
                ) : (
                  <p className="text-[11px] text-muted-foreground">تحلیل Keeper فقط برای مدیریت است.</p>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {role === "management" && (
        <p className="text-[11px] text-muted-foreground">
          صف و راهنمای اتصال در{" "}
          <Link href="/baryon" className="underline">
            هاب نگهبان
          </Link>{" "}
          است. ارسال پیامک از این دکمه انجام نمی‌شود.
        </p>
      )}
    </div>
  )
}
