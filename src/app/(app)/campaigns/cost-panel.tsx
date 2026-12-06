"use client"

// هزینهٔ پیامک به تفکیک ماه شمسی (v1.50 — خواستهٔ مالک ۲۰۲۶-۰۸-۲۵).
//
// ⚠️ قیمتِ واردنشده **صفر نیست، نامعلوم است.** قطعه‌هایی که خطشان قیمت ندارد
// جدا نشان داده می‌شوند تا کسی جمعِ ناقص را «هزینهٔ ماه» نخواند.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { smsKindLabelFa } from "@/lib/sms-kinds"

type Bucket = { line: string; kind: string; messages: number; parts: number; cost: number | null }
type CampaignSpend = { campaignId: string; messages: number; parts: number; cost: number | null }
type Cost = {
  period: string
  messages: number
  parts: number
  cost: number
  unpricedParts: number
  byLine: Bucket[]
  byCampaign?: CampaignSpend[]
  lines: { serviceLine: string; marketingLine: string; partPrice: Record<string, number> }
}

const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))

export function CostPanel() {
  const [period, setPeriod] = React.useState("")
  // `undefined` یعنی «هنوز نیامده»، `null` یعنی «آمد و شکست خورد» — پرچمِ
  // جدای `loading` لازم نیست و `setState` همگام داخل `effect` هم پیش نمی‌آید
  const [data, setData] = React.useState<Cost | null | undefined>(undefined)
  const [names, setNames] = React.useState<Record<string, string>>({})

  React.useEffect(() => {
    let dropped = false
    const query = period ? `?period=${encodeURIComponent(toLatinDigits(period))}` : ""
    apiFetch<Cost>(`/api/v1/sms/cost${query}`)
      .then((d) => !dropped && setData(d))
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setData(null)
      })
    apiFetch<{ rows: { id: string; name: string }[] }>("/api/v1/campaigns?pageSize=100")
      .then((c) => {
        if (dropped) return
        const map: Record<string, string> = {}
        for (const r of c.rows) map[r.id] = r.name
        setNames(map)
      })
      .catch(() => {})
    return () => {
      dropped = true
    }
  }, [period])
  const loading = data === undefined

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="period">دوره (ماه شمسی)</Label>
          <Input
            id="period"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder={data?.period ?? "1405-06"}
            className="w-32"
          />
        </div>
        <p className="pb-2 text-[11px] text-muted-foreground">
          خالی یعنی ماه جاری. فقط پیامک‌های واقعاً ارسال‌شده شمرده می‌شوند — صف‌شده و
          ناموفق پولی خرج نکرده‌اند.
        </p>
      </div>

      {loading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">در حال محاسبه…</p>
      ) : !data ? null : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="دوره" text={toPersianDigits(data.period)} />
            <Stat label="پیامک" text={fa(data.messages)} />
            <Stat label="قطعه" text={fa(data.parts)} />
            <Stat
              label="هزینه"
              text={data.parts === 0 ? "—" : formatRial(data.cost)}
              hint={
                data.unpricedParts > 0
                  ? `${fa(data.unpricedParts)} قطعه قیمت ندارد و در این عدد نیست`
                  : undefined
              }
            />
          </div>

          {data.unpricedParts > 0 && (
            <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
              قیمت هر قطعه برای بعضی خط‌ها وارد نشده، پس این جمع ناقص است. در «تنظیمات
              کلینیک» قیمت هر خط را وارد کن.
            </p>
          )}

          {data.byLine.length === 0 ? (
            <p className="rounded-2xl border bg-card py-8 text-center text-xs text-muted-foreground">
              در این دوره پیامکی ارسال نشده.
            </p>
          ) : (
            <section className="overflow-hidden rounded-2xl border bg-card">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-right">
                  <tr>
                    <th className="p-2.5 font-medium">خط</th>
                    <th className="p-2.5 font-medium">نوع</th>
                    <th className="p-2.5 font-medium">پیامک</th>
                    <th className="p-2.5 font-medium">قطعه</th>
                    <th className="p-2.5 font-medium">هزینه</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.byLine.map((b) => (
                    <tr key={`${b.line}|${b.kind}`}>
                      <td className="p-2.5">
                        {b.line === "?" ? (
                          <span className="text-muted-foreground">ثبت‌نشده</span>
                        ) : (
                          toPersianDigits(b.line)
                        )}
                        {b.line === data.lines.marketingLine && " (تبلیغاتی)"}
                        {b.line === data.lines.serviceLine && " (خدماتی)"}
                      </td>
                      <td className="p-2.5">{smsKindLabelFa(b.kind)}</td>
                      <td className="p-2.5">{fa(b.messages)}</td>
                      <td className="p-2.5">{fa(b.parts)}</td>
                      <td className="p-2.5">
                        {b.cost === null ? (
                          <span className="text-muted-foreground">قیمت ندارد</span>
                        ) : (
                          formatRial(b.cost)
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {(data.byCampaign?.length ?? 0) > 0 && (
            <section className="overflow-hidden rounded-2xl border bg-card">
              <div className="border-b bg-muted/50 px-2.5 py-2 text-xs font-medium">به تفکیک کمپین</div>
              <table className="w-full text-xs">
                <thead className="bg-muted/30 text-right">
                  <tr>
                    <th className="p-2.5 font-medium">کمپین</th>
                    <th className="p-2.5 font-medium">پیامک</th>
                    <th className="p-2.5 font-medium">قطعه</th>
                    <th className="p-2.5 font-medium">هزینه</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.byCampaign!.map((b) => (
                    <tr key={b.campaignId}>
                      <td className="p-2.5">{names[b.campaignId] ?? b.campaignId.slice(0, 8)}</td>
                      <td className="p-2.5">{fa(b.messages)}</td>
                      <td className="p-2.5">{fa(b.parts)}</td>
                      <td className="p-2.5">
                        {b.cost === null ? (
                          <span className="text-muted-foreground">قیمت ندارد</span>
                        ) : (
                          formatRial(b.cost)
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function Stat({ label, text, hint }: { label: string; text: string; hint?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-3">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-medium">{text}</div>
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  )
}
