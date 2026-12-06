"use client"

import * as React from "react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { formatRial } from "@/components/money"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { formatJalali } from "@/lib/date"
import { finalSettlement, jalaliPeriodOf, periodWindow } from "@/lib/settlement"
import { useCan } from "@/components/session-context"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

type Provider = { id: string; name: string }
type SettlementRow = {
  providerId: string | null
  gross: number
  consumableCost: number
  clinicShare: number
  /** LAZ-67: after materials for SALES; equals clinicShare for PROFIT */
  clinicNetAfterMaterials?: number
  providerShare: number
  referralCommission: number
  detail: {
    lines?: Array<Record<string, unknown>>
    noContractCount?: number
    /** Own-line / pure-rent — excluded from clinic-share identity (LAZ-57) */
    exempt?: {
      totalNet?: number
      totalConsumableCost?: number
      records?: Array<{ recordId: string; reason: string }>
    }
  }
}
/** تعدیل دستی (۲۰۲۶-۰۸-۱۸) — مثبت یعنی بستانکارِ ارائه‌دهنده */
type Adjustment = {
  id: string
  providerId: string
  amount: number
  reason: string
  createdAt: string
}
type PeriodResult = {
  period: string
  status: "draft" | "closed"
  rows: SettlementRow[]
  adjustments?: Adjustment[]
  /** فقط `draft` — خدمت‌های تأییدنشده که تسویه نمی‌شمردشان */
  unconfirmed?: number
}

/** برچسب قلم‌های `detail.lines` موتور تسویه (`lib/settlement.ts`) */
const LINE_LABEL: Record<string, string> = {
  fixed_rent: "اجارهٔ ماهانه",
  pure_rent_full: "اجارهٔ خالص — درآمد مستأجر (معاف از تراز سهم)",
  renter_consumables: "مصرفیِ مستأجر (معاف از تراز سهم)",
  own_client_full: "مشتریِ خودِ لاین (صددرصد · معاف از تراز سهم)",
  own_client_consumables: "مصرفیِ مشتریِ خودِ لاین (معاف از تراز سهم)",
  desk_discount: "تخفیف و استرداد صندوق (از سهم کلینیک)",
  clinic_package: "پول دورهٔ بدون درمانگر (سهم کلینیک)",
}

/**
 * قلم‌ها بر حسب نوع جمع می‌شوند: `own_client_full` به ازای هر رکورد یک قلم است
 * و فهرست خامش صدها ردیف می‌شود. خدمت و ارائه‌دهنده داخل قلم نیست (فقط
 * `recordId`)، پس تفکیک همان «نوع · تعداد · مبلغ» است.
 */
function summarizeLines(lines: Array<Record<string, unknown>> = []) {
  const by = new Map<string, { count: number; amount: number }>()
  for (const l of lines) {
    const type = typeof l.type === "string" ? l.type : "نامشخص"
    const amount = typeof l.amount === "number" ? l.amount : 0
    const acc = by.get(type) ?? { count: 0, amount: 0 }
    by.set(type, { count: acc.count + 1, amount: acc.amount + amount })
  }
  return [...by].map(([type, v]) => ({ type, ...v }))
}

/** ماه شمسی جاری به قالب دوره (`1405-05`) — به وقت تهران */
function currentPeriod(): string {
  return jalaliPeriodOf(new Date())
}

export function SettlementsView() {
  // صفحه برای `sales` هم باز است (فهرست نقشِ `GET /settlements/[period]`) ولی
  // بستن و بازکردن دوره فقط `management` است — بدون این، فروش دکمه را می‌دید
  // و `403` می‌گرفت
  const canClose = useCan("management")
  const [period, setPeriod] = React.useState(currentPeriod)
  const [input, setInput] = React.useState(period)
  const [result, setResult] = React.useState<PeriodResult | null>(null)
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [loading, setLoading] = React.useState(true)
  /** شکست بارگذاری ≠ «چیزی برای تسویه نیست» */
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [closing, setClosing] = React.useState(false)
  const [openRow, setOpenRow] = React.useState<Set<string>>(new Set())
  // «ماه تمام شده؟» — `Date.now()` در بدنهٔ رندر ممنوع است، پس یک‌بار هنگام ساخت
  const [loadedAt] = React.useState(() => Date.now())
  const [extraProvider, setExtraProvider] = React.useState("")
  const [reloadKey, setReloadKey] = React.useState(0)

  React.useEffect(() => {
    apiFetch<{ rows: Provider[] } | Provider[]>("/api/v1/providers")
      .then((r) => setProviders(Array.isArray(r) ? r : r.rows))
      .catch((e: Error) => toast.error(e.message))
  }, [])

  const fetchSeq = React.useRef(0)
  React.useEffect(() => {
    if (!period) return
    const seq = ++fetchSeq.current
    apiFetch<PeriodResult>(`/api/v1/settlements/${period}`)
      .then((r) => {
        // بستنِ ردیف‌های باز همراهِ نشستنِ نتیجهٔ تازه، نه هم‌زمان با شروعِ
        // درخواست: `setState`ِ همگام داخل `effect` رندر آبشاری می‌سازد و
        // `lint` ردش می‌کند. ضمناً این‌طور ردیف‌های دورهٔ قبلی تا لحظهٔ
        // آمدنِ داده باز می‌مانند، که پرشِ کمتری هم دارد.
        if (seq === fetchSeq.current) {
          setOpenRow(new Set())
          setResult(r)
          setLoadError(null)
        }
      })
      .catch((e: Error) => {
        toast.error(e.message)
        // اعداد دوره قبلی زیر برچسب دوره جدید نمانند
        if (seq === fetchSeq.current) {
          setOpenRow(new Set())
          setResult(null)
          setLoadError(e.message)
        }
      })
      .finally(() => {
        if (seq === fetchSeq.current) setLoading(false)
      })
  }, [period, reloadKey])

  function applyPeriod(e: React.FormEvent) {
    e.preventDefault()
    const normalized = toLatinDigits(input.trim())
    if (!/^\d{4}-\d{2}$/.test(normalized)) {
      toast.error("قالب دوره: 1405-05")
      return
    }
    setLoading(true)
    setLoadError(null)
    setPeriod(normalized)
  }

  async function reopenPeriod() {
    if (!window.confirm(`دوره ${toPersianDigits(period)} باز شود؟ ارقام قطعی حذف و دوباره زنده محاسبه می‌شود.`)) return
    setClosing(true)
    try {
      await apiFetch(`/api/v1/settlements/${period}/reopen`, { method: "POST" })
      const r = await apiFetch<PeriodResult>(`/api/v1/settlements/${period}`)
      setResult(r)
      toast.success("دوره باز شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setClosing(false)
    }
  }

  async function closePeriod() {
    if (!window.confirm(`دوره ${toPersianDigits(period)} بسته شود؟ عددها قطعی می‌شوند و بعداً فقط با «بازکردن دوره» تغییر می‌کنند.`)) return
    setClosing(true)
    try {
      const r = await apiFetch<PeriodResult>(`/api/v1/settlements/${period}/close`, { method: "POST" })
      setResult(r)
      toast.success("دوره بسته شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setClosing(false)
    }
  }

  const periodEnded = (periodWindow(period)?.to.getTime() ?? Infinity) <= loadedAt
  const providerName = (id: string | null) =>
    id ? (providers.find((p) => p.id === id)?.name ?? "—") : "کلینیک"
  const noContractTotal = result?.rows.reduce((n, r) => n + (r.detail.noContractCount ?? 0), 0) ?? 0

  const adjustments = result?.adjustments ?? []
  const adjustmentsOf = (providerId: string | null) =>
    adjustments.filter((a) => a.providerId === providerId)
  const adjustmentSum = (providerId: string | null) =>
    adjustmentsOf(providerId).reduce((sum, a) => sum + a.amount, 0)
  /**
   * ارائه‌دهنده‌ای که فقط تعدیل دارد و ردیف تسویه ندارد (مثلاً بدون قرارداد و
   * بدون کارکرد) وگرنه تعدیلش نامرئی می‌ماند و پول گم می‌شود.
   */
  const orphanAdjustments = [
    ...new Set(
      adjustments
        .map((a) => a.providerId)
        .filter((id) => !result?.rows.some((r) => r.providerId === id)),
    ),
  ]

  async function addAdjustment(providerId: string, amount: number, reason: string) {
    await apiFetch(`/api/v1/settlements/${period}/adjustments`, {
      method: "POST",
      body: { providerId, amount, reason },
    })
    setResult(await apiFetch<PeriodResult>(`/api/v1/settlements/${period}`))
  }

  async function removeAdjustment(id: string) {
    if (!window.confirm("این تعدیل حذف شود؟")) return
    try {
      await apiFetch(`/api/v1/settlements/${period}/adjustments?id=${id}`, { method: "DELETE" })
      setResult(await apiFetch<PeriodResult>(`/api/v1/settlements/${period}`))
      toast.success("تعدیل حذف شد")
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const toggleRow = (id: string) =>
    setOpenRow((cur) => {
      const next = new Set(cur)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return (
    <div className="flex flex-col">
      <PageHeader title="تسویه ماهانه">
        <form onSubmit={applyPeriod} className="flex items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="st-period">دوره (ماه شمسی)</Label>
            <Input
              id="st-period"
              dir="ltr"
              className="w-32"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="1405-05"
            />
          </div>
          <Button type="submit" variant="outline">
            نمایش
          </Button>
        </form>
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">

      {loading ? (
        <p className="py-10 text-center text-sm text-muted-foreground">در حال بارگذاری…</p>
      ) : loadError ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-[13.5px] font-medium">تسویهٔ این دوره بارگذاری نشد</p>
          <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true)
              setLoadError(null)
              setReloadKey((n) => n + 1)
            }}
          >
            تلاش دوباره
          </Button>
        </div>
      ) : !result ||
        (result.rows.length === 0 &&
          (result.adjustments ?? []).length === 0 &&
          !(canClose && result.status === "draft")) ? (
        <p className="py-10 text-center text-sm text-muted-foreground">در این دوره چیزی برای تسویه نیست</p>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <p className="text-sm">
              وضعیت:{" "}
              <span className={result.status === "closed" ? "font-medium" : "text-muted-foreground"}>
                {result.status === "closed" ? "بسته و قطعی" : "پیش‌نویس (محاسبه زنده)"}
              </span>
            </p>
            {!canClose ? null : result.status === "draft" ? (
              // سرور ماهِ تمام‌نشده را `400` می‌دهد؛ دکمه‌ای که همیشه خطا می‌دهد نباید باشد
              !periodEnded ? (
                <span className="text-[12px] text-muted-foreground">پس از پایان ماه بسته می‌شود</span>
              ) : (
              <Button onClick={closePeriod} disabled={closing}>
                {closing ? "در حال بستن…" : "بستن دوره"}
              </Button>
              )
            ) : (
              <Button variant="outline" onClick={reopenPeriod} disabled={closing}>
                {closing ? "در حال بازکردن…" : "بازکردن دوره"}
              </Button>
            )}
          </div>

          {(result.unconfirmed ?? 0) > 0 && result.status === "draft" && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {toPersianDigits(String(result.unconfirmed))} خدمت هنوز تأیید پذیرش ندارد و در این
              محاسبه نیامده؛ تا تأیید نشوند دوره بسته نمی‌شود.
            </p>
          )}
          {noContractTotal > 0 && result.status === "draft" && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {toPersianDigits(String(noContractTotal))} رکورد بدون قرارداد سهم — سهمشان صفر محاسبه شده؛
              قبل از بستن دوره قرارداد ارائه‌دهنده را ثبت کنید.
            </p>
          )}

          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table stack>
              <TableHeader>
                <TableRow>
                  <TableHead>ارائه‌دهنده</TableHead>
                  <TableHead>کارکرد خالص</TableHead>
                  <TableHead>هزینه مصرفی</TableHead>
                  <TableHead>سهم ارائه‌دهنده</TableHead>
                  {/* ستون «کمیسیون ارجاع» برداشته شد — کمیسیون ارجاع برچیده شد
                      و همیشه صفر است (تصمیم مالک ۲۰۲۶-۰۸-۰۹) */}
                  <TableHead>سهم کلینیک</TableHead>
                  <TableHead>تسویه نهایی</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((r) => {
                  // `detail` را موتور از اول می‌ساخت و در جدول بسته هم ذخیره می‌شود؛
                  // تا حالا فقط جمعش دیده می‌شد
                  const lines = summarizeLines(r.detail?.lines)
                  const noContract = r.detail?.noContractCount ?? 0
                  const exemptCount = r.detail?.exempt?.records?.length ?? 0
                  const exemptNet = r.detail?.exempt?.totalNet ?? 0
                  const exemptCost = r.detail?.exempt?.totalConsumableCost ?? 0
                  // فرم تعدیل داخل همین تفکیک است؛ بدون شرطِ سوم، ارائه‌دهندهٔ
                  // درصدیِ ساده هیچ دکمه‌ای برای بازکردنش نداشت
                  const hasDetail =
                    lines.length > 0 ||
                    noContract > 0 ||
                    exemptCount > 0 ||
                    (canClose && result.status !== "closed")
                  const key = r.providerId ?? "clinic"
                  const open = openRow.has(key)
                  return (
                    <React.Fragment key={key}>
                      <TableRow>
                        {/* `data-label` سرستون را در حالت کارت موبایل جای
                            `thead` می‌گذارد؛ بدون آن عددها بی‌نام می‌شوند */}
                        <TableCell data-label="ارائه‌دهنده" className="max-md:font-medium">
                          {hasDetail ? (
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => toggleRow(key)}
                              className="text-accent-foreground hover:underline max-md:min-h-[44px]"
                            >
                              {providerName(r.providerId)}
                              <span className="ms-1.5 text-[11px] text-muted-foreground">
                                {open ? "بستن" : "تفکیک"}
                              </span>
                            </button>
                          ) : (
                            providerName(r.providerId)
                          )}
                        </TableCell>
                        <TableCell data-label="کارکرد خالص">{formatRial(r.gross)}</TableCell>
                        <TableCell data-label="هزینه مصرفی">
                          {formatRial(r.consumableCost)}
                        </TableCell>
                        <TableCell data-label="سهم ارائه‌دهنده">
                          {formatRial(r.providerShare)}
                        </TableCell>
                        <TableCell data-label="سهم کلینیک">
                          {formatRial(r.clinicShare)}
                          {typeof r.clinicNetAfterMaterials === "number" &&
                            r.clinicNetAfterMaterials !== r.clinicShare && (
                              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                                پس از مواد: {formatRial(r.clinicNetAfterMaterials)}
                              </span>
                            )}
                        </TableCell>
                        {/* پولی که واقعاً دست‌به‌دست می‌شود: اجاره منهای سهم
                            ارائه‌دهنده. سهم خودِ کلینیک از قبل در صندوق است و
                            طلب نیست — `finalSettlement` همین را می‌گوید. */}
                        <TableCell data-label="تسویه نهایی">
                          {(() => {
                            const manual = adjustmentSum(r.providerId)
                            const net = finalSettlement({
                              providerShare: r.providerShare,
                              detail: { lines: r.detail?.lines ?? [] },
                              adjustments: manual,
                            })
                            if (net === 0 && !manual) return "تسویه"
                            return (
                              <>
                                {net === 0 ? "تسویه" : formatRial(Math.abs(net))}
                                <span className="block text-[11px] text-muted-foreground">
                                  {net > 0
                                    ? "ارائه‌دهنده به کلینیک"
                                    : net < 0
                                      ? "کلینیک به ارائه‌دهنده"
                                      : ""}
                                  {/* بدون این، عددِ تعدیل‌شده با عددِ قرارداد فرقی
                                      نداشت و کسی نمی‌فهمید دستی عوض شده */}
                                  {manual !== 0 && (
                                    <span className="block">
                                      شامل تعدیل {manual > 0 ? "+" : "−"}
                                      {formatRial(Math.abs(manual))}
                                    </span>
                                  )}
                                </span>
                              </>
                            )
                          })()}
                        </TableCell>
                      </TableRow>
                      {open && (
                        <TableRow>
                          <TableCell colSpan={6} className="bg-muted/40">
                            <ul className="flex flex-col gap-1.5 text-[12.5px]">
                              {lines.map((l) => (
                                <li key={l.type} className="flex items-center justify-between gap-3">
                                  <span>
                                    {LINE_LABEL[l.type] ?? l.type}
                                    <span className="ms-1.5 text-[11px] text-muted-foreground">
                                      {toPersianDigits(String(l.count))} قلم
                                    </span>
                                  </span>
                                  <span>{formatRial(l.amount)}</span>
                                </li>
                              ))}
                              {exemptCount > 0 && (
                                <li className="flex items-center justify-between gap-3 text-muted-foreground">
                                  <span>
                                    معاف از تراز سهم کلینیک (مشتری خودِ لاین / اجارهٔ خالص)
                                    <span className="ms-1.5 text-[11px]">
                                      {toPersianDigits(String(exemptCount))} رکورد
                                      {exemptCost > 0
                                        ? ` · مصرفی ${formatRial(exemptCost)}`
                                        : ""}
                                    </span>
                                  </span>
                                  <span>{formatRial(exemptNet)}</span>
                                </li>
                              )}
                              {noContract > 0 && (
                                <li className="text-status-canceled-fg">
                                  {toPersianDigits(String(noContract))} رکورد بدون قرارداد سهم — سهمشان صفر حساب شده
                                </li>
                              )}
                              {adjustmentsOf(r.providerId).map((a) => (
                                <li key={a.id} className="flex items-center justify-between gap-3">
                                  <span>
                                    تعدیل دستی
                                    <span className="ms-1.5 text-[11px] text-muted-foreground">
                                      {a.reason} · {formatJalali(a.createdAt)}
                                    </span>
                                  </span>
                                  <span className="flex items-center gap-2">
                                    <span className={a.amount > 0 ? "text-status-done-fg" : "text-status-canceled-fg"}>
                                      {a.amount > 0 ? "+" : "−"}
                                      {formatRial(Math.abs(a.amount))}
                                    </span>
                                    {canClose && result?.status !== "closed" && (
                                      <button
                                        type="button"
                                        onClick={() => removeAdjustment(a.id)}
                                        className="rounded-lg border px-2 py-1 text-[11px] text-status-canceled-fg transition-colors hover:bg-surface-hover"
                                      >
                                        حذف
                                      </button>
                                    )}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {canClose && result?.status !== "closed" && r.providerId && (
                              <AdjustmentForm
                                providerId={r.providerId}
                                onAdd={addAdjustment}
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          {/* تعدیلِ ارائه‌دهنده‌ای که ردیف تسویه ندارد — بدون این بخش، پول
              ثبت‌شده هیچ‌جا دیده نمی‌شد */}
          {orphanAdjustments.length > 0 && (
            <section className="mt-4 rounded-2xl border bg-card p-4">
              <p className="text-[13px] font-medium">تعدیل بدون ردیف تسویه</p>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                این ارائه‌دهنده‌ها در این دوره نه کارکردی دارند نه اجاره‌ای، ولی تعدیل دستی
                برایشان ثبت شده است.
              </p>
              <ul className="mt-3 flex flex-col gap-1.5 text-[12.5px]">
                {orphanAdjustments.map((id) => (
                  <li key={id} className="flex items-center justify-between gap-3">
                    <span>
                      {providerName(id)}
                      <span className="ms-1.5 text-[11px] text-muted-foreground">
                        {adjustmentsOf(id)
                          .map((a) => a.reason)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className={adjustmentSum(id) > 0 ? "text-status-done-fg" : "text-status-canceled-fg"}>
                      {adjustmentSum(id) > 0 ? "+" : "−"}
                      {formatRial(Math.abs(adjustmentSum(id)))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {/* ارائه‌دهنده‌ای که این ماه ردیف تسویه ندارد (بدون کارکرد یا بدون
              قرارداد) هم گاهی تعدیل می‌خواهد — مثلاً علی‌الحساب. پیش‌تر راهی نبود. */}
          {canClose && result.status === "draft" && (
            <section className="mt-4 rounded-2xl border bg-card p-4">
              <p className="text-[13px] font-medium">تعدیل برای ارائه‌دهندهٔ بدون ردیف</p>
              <div className="mt-3 space-y-1.5">
                <Label htmlFor="adj-provider">ارائه‌دهنده</Label>
                <select
                  id="adj-provider"
                  className="h-[38px] w-full max-w-xs rounded-[10px] border bg-background px-3 text-[13px]"
                  value={extraProvider}
                  onChange={(e) => setExtraProvider(e.target.value)}
                >
                  <option value="">انتخاب کنید</option>
                  {providers
                    .filter((p) => !result.rows.some((r) => r.providerId === p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
              {extraProvider && (
                <AdjustmentForm key={extraProvider} providerId={extraProvider} onAdd={addAdjustment} />
              )}
            </section>
          )}
        </>
      )}
      </div>
    </div>
  )
}

/**
 * ثبت تعدیل دستی روی حساب یک ارائه‌دهنده (تصمیم مالک ۲۰۲۶-۰۸-۱۸).
 *
 * علامت از دید **ارائه‌دهنده** است و دو دکمهٔ جدا دارد نه یک فیلد علامت‌دار:
 * «منفیِ منفی» روی صفحهٔ پول اشتباهِ گران‌قیمتی است. دلیل اجباری است چون ردیفِ
 * پولِ بی‌دلیل، ماه بعد قابل دفاع نیست.
 */
function AdjustmentForm({
  providerId,
  onAdd,
}: {
  providerId: string
  onAdd: (providerId: string, amount: number, reason: string) => Promise<void>
}) {
  const [amount, setAmount] = React.useState("")
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const value = Number(toLatinDigits(amount))
  const valid = Number.isInteger(value) && value > 0 && reason.trim().length > 0

  async function submit(sign: 1 | -1) {
    setBusy(true)
    try {
      await onAdd(providerId, sign * value, reason.trim())
      setAmount("")
      setReason("")
      toast.success("تعدیل ثبت شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
      <div className="space-y-1.5">
        <Label htmlFor={`adj-amount-${providerId}`}>مبلغ تعدیل (ریال)</Label>
        <Input
          id={`adj-amount-${providerId}`}
          dir="ltr"
          className="h-[38px] w-[160px] text-right"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <div className="min-w-[180px] flex-1 space-y-1.5">
        <Label htmlFor={`adj-reason-${providerId}`}>دلیل</Label>
        <Input
          id={`adj-reason-${providerId}`}
          className="h-[38px]"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="مثلاً: علی‌الحساب پرداخت‌شده"
        />
      </div>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => submit(1)}
        className="h-[38px] max-md:h-[44px] rounded-[10px] border border-status-done/40 px-3 text-[12.5px] text-status-done-fg transition-colors hover:bg-status-done/10 disabled:opacity-50"
      >
        + به نفع ارائه‌دهنده
      </button>
      <button
        type="button"
        disabled={busy || !valid}
        onClick={() => submit(-1)}
        className="h-[38px] max-md:h-[44px] rounded-[10px] border border-status-canceled/40 px-3 text-[12.5px] text-status-canceled-fg transition-colors hover:bg-status-canceled/10 disabled:opacity-50"
      >
        − به نفع کلینیک
      </button>
    </div>
  )
}
