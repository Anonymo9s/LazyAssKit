"use client"

// پاسخ‌های پیامکی — فیلتر کمپین/CTA/تاریخ + خروجی اکسل فهرست فیلترشده.
import * as React from "react"
import { Download, Loader2, RefreshCw, UserPlus } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatJalali, formatTehranTime, tehranIsoDate } from "@/lib/date"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"

type Reply = {
  id: string
  fromPhone: string
  body: string
  receivedAt: string
  lineNumber: string | null
  campaignId: string | null
  campaignName: string | null
  ctaCode: string | null
  leadId: string | null
}

type CampaignOpt = { id: string; name: string; ctaCode: string | null }

const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))

export function RepliesPanel() {
  const [rows, setRows] = React.useState<Reply[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [campaigns, setCampaigns] = React.useState<CampaignOpt[]>([])
  const [pulling, setPulling] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const [nonce, setNonce] = React.useState(0)
  const [matched, setMatched] = React.useState<"all" | "true" | "false">("all")
  const [campaignId, setCampaignId] = React.useState("")
  const [ctaCode, setCtaCode] = React.useState("")
  const [from, setFrom] = React.useState("")
  const [to, setTo] = React.useState("")
  const load = React.useCallback(() => setNonce((n) => n + 1), [])

  React.useEffect(() => {
    apiFetch<{ rows: CampaignOpt[] }>("/api/v1/campaigns?channel=sms&pageSize=100")
      .then((d) => setCampaigns(d.rows))
      .catch(() => {})
  }, [])

  React.useEffect(() => {
    let dropped = false
    const params = new URLSearchParams({ matched, limit: "200" })
    if (campaignId) params.set("campaignId", campaignId)
    const cta = toLatinDigits(ctaCode.trim())
    if (cta) params.set("ctaCode", cta)
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    apiFetch<Reply[]>(`/api/v1/sms/inbound?${params}`)
      .then((r) => {
        if (dropped) return
        setRows(r)
        setLoadError(null)
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setLoadError(e.message)
        setRows(null)
      })
    return () => {
      dropped = true
    }
  }, [nonce, matched, campaignId, ctaCode, from, to])

  const loading = rows === null && !loadError

  React.useEffect(() => {
    let dropped = false
    const tick = () => {
      apiFetch<{ pulled: number; matched: number }>("/api/v1/sms/pull-replies", { method: "POST" })
        .then((r) => {
          if (!dropped && r.pulled > 0) setNonce((n) => n + 1)
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 60 * 60 * 1000)
    return () => {
      dropped = true
      clearInterval(timer)
    }
  }, [])

  async function pull() {
    setPulling(true)
    try {
      const r = await apiFetch<{ pulled: number; matched: number; scanned: number }>(
        "/api/v1/sms/pull-replies",
        { method: "POST" },
      )
      toast.success(
        r.pulled === 0
          ? "پاسخ تازه‌ای نبود"
          : `${fa(r.pulled)} پاسخ تازه · ${fa(r.matched)} به کمپین خورد`,
      )
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPulling(false)
    }
  }

  async function toLead(id: string) {
    setBusyId(id)
    try {
      const r = await apiFetch<{ leadId: string; merged: boolean }>(
        `/api/v1/sms/inbound/${id}/to-lead`,
        { method: "POST" },
      )
      toast.success(r.merged ? "به سرنخِ باز همین شماره چسبید" : "سرنخ ساخته شد")
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function exportXlsx() {
    setExporting(true)
    try {
      const params = new URLSearchParams({ matched })
      if (campaignId) params.set("campaignId", campaignId)
      const cta = toLatinDigits(ctaCode.trim())
      if (cta) params.set("ctaCode", cta)
      if (from) params.set("from", from)
      if (to) params.set("to", to)
      const response = await fetch(`/api/v1/sms/inbound/export?${params}`, { cache: "no-store" })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? "خروجی ساخته نشد")
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = `vishnu-sms-replies-${tehranIsoDate(new Date())}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      toast.success("فایل اکسل دانلود شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const matchedRows = rows?.filter((r) => r.campaignId) ?? []
  const unmatched = rows?.filter((r) => !r.campaignId) ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          پاسخ‌ها روی خط خدماتی می‌نشینند و <strong>هر ساعت خودکار</strong> خوانده می‌شوند.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void exportXlsx()} disabled={exporting || loading}>
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            خروجی اکسل
          </Button>
          <Button variant="secondary" size="sm" onClick={pull} disabled={pulling}>
            {pulling ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            به‌روزرسانی با کد CTA
          </Button>
        </div>
      </div>

      <div className="grid gap-3 rounded-2xl border bg-card p-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="space-y-1">
          <Label htmlFor="rp-matched">تطبیق</Label>
          <select
            id="rp-matched"
            value={matched}
            onChange={(e) => setMatched(e.target.value as typeof matched)}
            className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
          >
            <option value="all">همه</option>
            <option value="true">خورده به کمپین</option>
            <option value="false">نامشخص</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-campaign">کمپین</Label>
          <select
            id="rp-campaign"
            value={campaignId}
            onChange={(e) => setCampaignId(e.target.value)}
            className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
          >
            <option value="">همه</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.ctaCode ? ` (${toPersianDigits(c.ctaCode)})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-cta">کد CTA</Label>
          <Input
            id="rp-cta"
            dir="ltr"
            inputMode="numeric"
            placeholder="مثلاً 7"
            value={ctaCode}
            onChange={(e) => setCtaCode(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-from">از تاریخ</Label>
          <Input id="rp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-to">تا تاریخ</Label>
          <Input id="rp-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {loadError && rows === null ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-[13.5px] font-medium">پاسخ‌ها بارگذاری نشد</p>
          <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoadError(null)
              setRows(null)
              load()
            }}
          >
            تلاش دوباره
          </Button>
        </div>
      ) : loading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن…</p>
      ) : rows!.length === 0 ? (
        <p className="rounded-2xl border bg-card py-8 text-center text-xs text-muted-foreground">
          با این فیلتر پاسخی نیست. فیلتر را عوض کنید یا «به‌روزرسانی با کد CTA» را بزنید.
        </p>
      ) : (
        <>
          <p className="text-[11px] text-muted-foreground">{fa(rows!.length)} پاسخ در فهرست (حداکثر ۲۰۰)</p>
          <Group title={`خورده به کمپین (${fa(matchedRows.length)})`} rows={matchedRows} onLead={toLead} busyId={busyId} />
          <Group
            title={`نامشخص (${fa(unmatched.length)})`}
            rows={unmatched}
            onLead={toLead}
            busyId={busyId}
            hint="اگر کد CTA تازه گذاشتی، دوباره به‌روزرسانی را بزن."
          />
        </>
      )}
    </div>
  )
}

function Group({
  title,
  rows,
  onLead,
  busyId,
  hint,
}: {
  title: string
  rows: Reply[]
  onLead: (id: string) => void
  busyId: string | null
  hint?: string
}) {
  if (rows.length === 0) return null
  return (
    <section className="rounded-2xl border bg-card">
      <div className="border-b p-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
      </div>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 p-3 text-xs">
            <span className="font-mono">{toPersianDigits(r.fromPhone)}</span>
            <span className="rounded-lg bg-muted px-2 py-0.5">{r.body || "«خالی»"}</span>
            {r.campaignName && <span className="text-muted-foreground">{r.campaignName}</span>}
            {r.ctaCode && (
              <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-primary">
                CTA {toPersianDigits(r.ctaCode)}
              </span>
            )}
            <span className="text-muted-foreground">
              {formatJalali(r.receivedAt)} · {toPersianDigits(formatTehranTime(r.receivedAt))}
            </span>
            <span className="grow" />
            {r.leadId ? (
              <span className="text-muted-foreground">سرنخ ساخته شد ✓</span>
            ) : (
              <Button size="sm" variant="secondary" disabled={busyId === r.id} onClick={() => onLead(r.id)}>
                {busyId === r.id ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
                ساخت سرنخ
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
