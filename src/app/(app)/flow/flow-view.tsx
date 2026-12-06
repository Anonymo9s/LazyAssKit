"use client"

// «جریان امروز» (طرح `4b`) — صفحهٔ خانهٔ پذیرش (تصمیم مالک ۲۰۲۶-۰۸-۱۰).
//
// از روی کارت پورت شده: ردیف کارت‌های ارائه‌دهنده بالا، بعد دو ستون نابرابر
// (سالن انتظار `624` و تمام‌شده `332` با فاصلهٔ ۱۶). تنها منبع داده
// `GET /api/v1/visits` است.
import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { ReceptionView } from "../reception/reception-view"
import { useCan } from "@/components/session-context"
import { EmptyState, PageHeader, Skeleton } from "@/components/design-bits"
import { formatJalali, formatTehranTime, tehranIsoDate } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { queueOrder } from "@/lib/visit"
import type { VisitRow } from "@/lib/visit-types"
import type { VisitsResponse } from "@/lib/visit-types"
import { Users, UserCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CancelDialog } from "../appointments/cancel-dialog"
import { ReminderCalls } from "../recalls/reminder-calls"
import { ColumnCard, DoneRow, PendingRow, ProviderCard, QueueRow, StaleVisitRow } from "./flow-bits"
import { FlowFollowUps } from "./flow-follow-ups"

/**
 * چهار بخش صفحه روی موبایل پشت‌سرهم سه صفحه اسکرول می‌شدند. تب افقی فقط زیر
 * `md` می‌آید و دسکتاپ همچنان هر چهار بخش را با هم نشان می‌دهد — چیزی پنهان
 * نمی‌شود، فقط ترتیب دیدنش عوض می‌شود.
 */
type FlowTab = "providers" | "queue" | "done" | "pending"

function MobileTabs({
  value,
  onChange,
  items,
}: {
  value: FlowTab
  onChange: (v: FlowTab) => void
  items: readonly { key: FlowTab; label: string; count: number }[]
}) {
  return (
    <div
      role="tablist"
      className="-mx-[26px] flex gap-[6px] overflow-x-auto px-[26px] pb-1 md:hidden [mask-image:linear-gradient(to_left,transparent_0,black_18px,black_calc(100%-18px),transparent_100%)]"
    >
      {items.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cn(
            "flex min-h-[44px] shrink-0 items-center gap-[6px] rounded-[11px] border px-[13px] text-[12.5px] transition-colors",
            value === t.key
              ? "border-primary bg-primary/[0.08] font-medium text-accent-foreground"
              : "border-input text-muted-foreground",
          )}
        >
          {t.label}
          <span className="tabular-nums opacity-70">{toPersianDigits(String(t.count))}</span>
        </button>
      ))}
    </div>
  )
}

const REFRESH_MS = 60_000
const QUEUE_STATUSES = ["booked", "confirmed", "arrived"] as const
const DONE_STATUSES = ["done", "no_show", "canceled", "expired"] as const

export type PendingItem = {
  id: string
  appointmentId: string | null
  performedAt: string
  amount: number
  discount: number
  serviceName: string
  providerName: string
  patientName: string
  patientCode: string
}
type PendingResponse = { rows: PendingItem[] }

export function FlowView({
  canConfirm,
  canConfirmBacklog,
  initialReception = false,
}: {
  canConfirm: boolean
  /** عقب‌ماندگی روزهای گذشته فقط با مدیریت تأیید می‌شود */
  canConfirmBacklog: boolean
  /** `/flow?tab=reception` — همان مقصدی که `/reception` قدیمی به آن هدایت می‌شود */
  initialReception?: boolean
}) {
  const canReceive = useCan("management", "secretary")
  // «پذیرش» صفحهٔ جدا نیست (v1.76): جست‌وجو و ثبت مراجع همین‌جا، با یک دکمه،
  // باز و بسته می‌شود تا منشی برای یک کار روزمره بین دو صفحه نرود
  const [reception, setReception] = React.useState(initialReception && canReceive)
  const [rows, setRows] = React.useState<VisitRow[]>([])
  // ویزیت‌هایی که روزهای قبل باز ماندند — جدا، تا بسته یا لغو شوند
  const [stale, setStale] = React.useState<VisitRow[]>([])
  const [loading, setLoading] = React.useState(true)
  /** شکست بارگذاری روز ≠ «امروز نوبتی نیست» */
  const [visitsError, setVisitsError] = React.useState<string | null>(null)
  /** شکست صف تأیید ≠ مخفی‌کردن تب «منتظر تأیید» */
  const [pendingError, setPendingError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  // «چند دقیقه داخل است» به ساعت جاری نیاز دارد؛ `Date.now()` هنگام رندر ممنوع
  // است، پس یک‌بار در `effect` گرفته و هر دقیقه تازه می‌شود
  const [now, setNow] = React.useState(0)
  const today = React.useMemo(() => tehranIsoDate(new Date()), [])

  // کارِ تأیید هم همین‌جاست، نه صفحهٔ جدا (تصمیم مالک ۲۰۲۶-۰۸-۱۱)
  const [pending, setPending] = React.useState<PendingItem[]>([])
  const [backlog, setBacklog] = React.useState<PendingItem[]>([])

  const load = React.useCallback(() => {
    apiFetch<VisitsResponse>(`/api/v1/visits?day=${today}`)
      .then((r) => {
        setRows(r.rows)
        setVisitsError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setVisitsError(e.message)
      })
      .finally(() => setLoading(false))
    apiFetch<VisitsResponse>(`/api/v1/visits?day=${today}&open=earlier`)
      .then((r) => setStale(r.rows))
      .catch(() => setStale([]))
    if (canConfirm) {
      Promise.all([
        apiFetch<PendingResponse>("/api/v1/service-records/pending"),
        apiFetch<PendingResponse>("/api/v1/service-records/pending?scope=backlog"),
      ])
        .then(([todayPending, backlogPending]) => {
          setPending(todayPending.rows)
          setBacklog(backlogPending.rows)
          setPendingError(null)
        })
        .catch((e: Error) => {
          setPending([])
          setBacklog([])
          setPendingError(e.message)
        })
    }
  }, [today, canConfirm])

  async function confirmRecord(recordId: string) {
    setBusy(true)
    try {
      await apiFetch(`/api/v1/service-records/${recordId}/confirm`, { method: "POST" })
      load()
      toast.success("خدمت تأیید شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  React.useEffect(() => {
    const tick = () => {
      setNow(Date.now())
      load()
    }
    tick()
    const timer = setInterval(tick, REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])

  /**
   * نوبتِ بی‌ارائه‌دهنده را سرور داخل نمی‌فرستد (فاز ۳)، پس همین‌جا یکی
   * انتخاب می‌شود و با همان `PATCH` می‌رود — وگرنه پذیرش بن‌بست می‌خورد.
   */
  const [assigning, setAssigning] = React.useState<VisitRow | null>(null)
  // لغو از `/flow` هم دلیل می‌خواهد (تصمیم مالک ۲۰۲۶-۰۸-۱۱) — پیش‌تر فقط
  // `window.confirm` بود و ویزیت بی‌دلیل لغو می‌شد
  const [canceling, setCanceling] = React.useState<VisitRow | null>(null)

  async function cancelVisit(input: { status: string; cancelReason: string }) {
    if (!canceling) return
    setBusy(true)
    try {
      await apiFetch(`/api/v1/appointments/${canceling.id}`, { method: "PATCH", body: input })
      setCanceling(null)
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const [assignProvider, setAssignProvider] = React.useState("")
  const [providerOptions, setProviderOptions] = React.useState<{ id: string; name: string }[]>([])

  async function move(
    row: VisitRow,
    status: "arrived" | "in_visit" | "done" | "canceled",
    providerId?: string,
  ) {
    if (status === "in_visit" && !row.provider && !providerId) {
      setAssignProvider("")
      setAssigning(row)
      if (!providerOptions.length)
        apiFetch<{ rows: { id: string; name: string }[] } | { id: string; name: string }[]>("/api/v1/providers")
          .then((r) => setProviderOptions(Array.isArray(r) ? r : r.rows))
          .catch((e: Error) => toast.error(e.message))
      return
    }
    setBusy(true)
    try {
      await apiFetch(`/api/v1/appointments/${row.id}`, {
        method: "PATCH",
        body: providerId ? { status, providerId } : { status },
      })
      setAssigning(null)
      load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const [tab, setTab] = React.useState<FlowTab>("providers")
  const inVisit = rows.filter((r) => r.status === "in_visit")
  // ویزیتِ باز بدون ارائه‌دهنده (پیش از گارد فاز ۳ ساخته شده) در هیچ کارتی
  // نمی‌نشیند؛ کنار ویزیت‌های جامانده نشان داده می‌شود تا بسته یا لغو شود
  const orphans = [...stale, ...inVisit.filter((r) => !r.provider)]
  const queue = queueOrder(
    rows.filter((r) => (QUEUE_STATUSES as readonly string[]).includes(r.status)),
  )
  const done = rows.filter((r) => (DONE_STATUSES as readonly string[]).includes(r.status))
  // «رسید» دکمهٔ جدا ندارد، پس نفر بعدیِ هر ارائه‌دهنده همان نوبت بعدیِ اوست
  const waiting = queue

  // کارت ارائه‌دهنده فقط برای کسانی که امروز نوبت دارند — فهرست کامل کارکنان
  // صفحه را پر می‌کرد بدون اینکه چیزی بگوید
  // خطای بارگذاری صف تأیید هم تب را نگه می‌دارد تا «تلاش دوباره» دیده شود
  const showPending = canConfirm && (pending.length > 0 || backlog.length > 0 || !!pendingError)

  const providers = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const r of rows) if (r.provider) map.set(r.provider.id, r.provider.name)
    return [...map].map(([id, name]) => ({ id, name }))
  }, [rows])

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow={`${formatJalali(new Date(), "EEEE d MMMM")} · ${toPersianDigits(String(rows.length))} نوبت`}
        title={reception ? "پذیرش مراجع" : "امروز"}
      >
        {/*
          «ثبت خدمت» تا `v1.51` برای منشی **هیچ راه ورودی نداشت**: تنها لینکش
          در فهرست میان‌برهای صفحهٔ خانه بود و منشی هرگز آن صفحه را نمی‌بیند
          (نقشش به `/flow` هدایت می‌شود). تنها بازماندهٔ راه، «افزودن خدمت
          قبلی» در پروندهٔ بیمار بود که برچسبش هم چیز دیگری را می‌رساند.
          خدمتِ همین ویزیت از خودِ پروندهٔ جلسه ثبت می‌شود؛ این دکمه برای
          مراجعِ بی‌نوبت است.
        */}
        <Link
          href="/service-records/new"
          className="flex h-[38px] max-md:h-[44px] items-center rounded-[10px] px-[14px] text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          ثبت خدمت
        </Link>
        {/* اقدام اصلی صفحه در طرح، به‌شکل دکمهٔ کادر بنفش. `/reception` نقش «لاین» را
            برمی‌گرداند (فاز ۴)، پس لینکش فقط برای مدیریت و پذیرش */}
        {canReceive && (
        <button
          type="button"
          aria-pressed={reception}
          onClick={() => setReception((v) => !v)}
          className="flex h-[38px] max-md:h-[44px] items-center rounded-[10px] border border-primary px-[16px] text-[13px] font-medium text-accent-foreground transition-colors hover:bg-accent"
        >
          {reception ? "بازگشت به جریان امروز" : "+ پذیرش مراجع"}
        </button>
        )}
      </PageHeader>

      <div className="flex flex-col gap-[18px] px-[26px] py-5">
        {reception ? (
          <ReceptionView embedded />
        ) : loading ? (
          <Skeleton className="h-64" />
        ) : visitsError && rows.length === 0 ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center"
          >
            <p className="text-[13.5px] font-medium">نوبت‌های امروز بارگذاری نشد</p>
            <p className="max-w-md px-4 text-[12px] text-muted-foreground">{visitsError}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoading(true)
                setVisitsError(null)
                load()
              }}
            >
              تلاش دوباره
            </Button>
          </div>
        ) : (
          <>
            {visitsError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-[12.5px]"
              >
                <span>به‌روزرسانی نوبت‌ها ناموفق بود: {visitsError}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => load()}>
                  تلاش دوباره
                </Button>
              </div>
            )}
            <MobileTabs
              value={tab}
              onChange={setTab}
              items={[
                { key: "providers", label: "ارائه‌دهنده‌ها", count: providers.length },
                { key: "queue", label: "نوبت‌های امروز", count: queue.length },
                { key: "done", label: "تمام‌شده", count: done.length },
                ...(showPending
                  ? ([{ key: "pending", label: "منتظر تأیید", count: pending.length + backlog.length }] as const)
                  : []),
              ]}
            />
            {/* بیرون از تب‌ها: تا بسته نشوند، هر روز باید دیده شوند */}
            {!reception && (
              <div className="flex flex-col gap-3">
                <ReminderCalls />
                <FlowFollowUps />
              </div>
            )}
            {orphans.length > 0 && (
              <ColumnCard
                title="ویزیت‌های باز جامانده"
                meta={`${toPersianDigits(String(orphans.length))} ویزیت · پایان یا لغو کنید`}
              >
                <ul className="flex flex-col gap-[7px]">
                  {orphans.map((row) => (
                    <StaleVisitRow
                      key={row.id}
                      row={row}
                      busy={busy}
                      onEnd={(r) => move(r, "done")}
                      onCancel={setCanceling}
                    />
                  ))}
                </ul>
              </ColumnCard>
            )}
            <section className={cn(tab !== "providers" && "max-md:hidden")}>
              <p className="text-[11.5px] text-muted-foreground">
                ارائه‌دهنده‌ها — چه کسی در ویزیت است
              </p>
              {providers.length === 0 ? (
                <EmptyState icon={UserCheck} action={{ label: "ثبت نوبت", href: "/appointments" }}>
                  امروز نوبتی با ارائه‌دهنده ثبت نشده است
                </EmptyState>
              ) : (
                <div className="mt-[14px] grid gap-[14px] sm:grid-cols-2 xl:grid-cols-3">
                  {providers.map((p) => (
                    <ProviderCard
                      key={p.id}
                      name={p.name}
                      current={inVisit.find((r) => r.provider?.id === p.id) ?? null}
                      next={waiting.find((r) => r.provider?.id === p.id) ?? null}
                      now={now}
                      busy={busy}
                      onEnd={(row) => move(row, "done")}
                      onSendIn={(row) => move(row, "in_visit")}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* دو ستون نابرابر طرح: نوبت‌های امروز پهن، تمام‌شده باریک */}
            <div
              className={cn(
                "grid gap-[16px] lg:grid-cols-[minmax(0,1fr)_332px]",
                tab !== "queue" && tab !== "done" && "max-md:hidden",
                // در موبایل هر تب فقط کارت خودش را نشان می‌دهد
                tab === "queue" && "max-md:[&>*:nth-child(2)]:hidden",
                tab === "done" && "max-md:[&>*:nth-child(1)]:hidden",
              )}
            >
              <ColumnCard
                title="نوبت‌های امروز"
                meta={`${toPersianDigits(String(queue.length))} نوبت · به ترتیب ساعت`}
              >
                {queue.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    action={canReceive ? { label: "پذیرش مراجع", onClick: () => setReception(true) } : undefined}
                  >
                    نوبت باقی‌مانده‌ای نیست
                  </EmptyState>
                ) : (
                  <ul className="flex flex-col gap-[7px]">
                    {queue.map((row, i) => (
                      <QueueRow
                        key={row.id}
                        row={row}
                        index={i}
                        now={now}
                        busy={busy}
                        onSendIn={(r) => move(r, "in_visit")}
                        onCancel={setCanceling}
                      />
                    ))}
                  </ul>
                )}
              </ColumnCard>

              <ColumnCard
                title="تمام‌شده"
                meta={`${toPersianDigits(String(done.length))} نفر`}
              >
                {done.length === 0 ? (
                  <EmptyState icon={UserCheck}>هنوز ویزیتی تمام نشده است</EmptyState>
                ) : (
                  <ul className="flex flex-col gap-[7px]">
                    {done.map((row) => (
                      <DoneRow key={row.id} row={row} />
                    ))}
                  </ul>
                )}
              </ColumnCard>
            </div>

            {/* تأیید خدمتِ پزشک — همین‌جا، نه صفحهٔ جدا */}
            {showPending && (
              <ColumnCard
                className={cn(tab !== "pending" && "max-md:hidden")}
                title="منتظر تأیید"
                meta={
                  pendingError
                    ? "بارگذاری ناموفق"
                    : backlog.length
                      ? `${toPersianDigits(String(pending.length))} امروز · ${toPersianDigits(String(backlog.length))} از روزهای گذشته`
                      : `${toPersianDigits(String(pending.length))} خدمت`
                }
              >
                {pendingError ? (
                  <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
                    <p className="text-[13px] font-medium">صف تأیید بارگذاری نشد</p>
                    <p className="max-w-md px-4 text-[12px] text-muted-foreground">{pendingError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setPendingError(null)
                        load()
                      }}
                    >
                      تلاش دوباره
                    </Button>
                  </div>
                ) : (
                <ul className="flex flex-col gap-[7px]">
                  {pending.map((row) => (
                    <PendingRow
                      key={row.id}
                      row={row}
                      busy={busy}
                      canConfirm
                      onConfirm={confirmRecord}
                    />
                  ))}
                  {backlog.map((row) => (
                    <PendingRow
                      key={row.id}
                      row={row}
                      busy={busy}
                      canConfirm={canConfirmBacklog}
                      onConfirm={confirmRecord}
                    />
                  ))}
                </ul>
                )}
              </ColumnCard>
            )}
          </>
        )}
      </div>
      {canceling && (
        <CancelDialog
          patientName={canceling.patient?.name ?? "رزرو"}
          time={toPersianDigits(formatTehranTime(canceling.startsAt))}
          busy={busy}
          allowNoShow={canceling.status !== "in_visit"}
          onClose={() => setCanceling(null)}
          onConfirm={cancelVisit}
        />
      )}
      <Dialog open={assigning !== null} onOpenChange={(o) => !o && setAssigning(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>ارائه‌دهندهٔ {assigning?.patient?.name ?? "این نوبت"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="flow-assign">این نوبت ارائه‌دهنده ندارد؛ چه کسی ویزیت می‌کند؟</Label>
            <Select value={assignProvider} onValueChange={setAssignProvider}>
              <SelectTrigger id="flow-assign" className="w-full">
                <SelectValue placeholder="انتخاب کنید" />
              </SelectTrigger>
              <SelectContent>
                {providerOptions.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              disabled={busy || !assignProvider}
              onClick={() => assigning && move(assigning, "in_visit", assignProvider)}
            >
              فرستادن داخل
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
