"use client"

// تب «دوره‌ها»ی پروندهٔ بیمار — از `page.tsx` جدا شد (طرح بازطراحی دوره‌ها، بخش ۵).
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { usePaymentRequest } from "@/components/use-payment-request"
import {
  formatJalaliDayLong,
  fromIsoDateOnly,
  tehranIsoDate,
  tehranNow,
  toIsoDateOnly,
} from "@/lib/date"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { useCan } from "@/components/session-context"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { formatRial } from "@/components/money"
import { PAYMENT_ENTRY_METHODS, PAYMENT_METHOD_LABEL } from "@/lib/visit-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

/** یک خدمت از دورهٔ خریداری‌شده، با مانده‌اش (v1.16) */
type SoldItem = { serviceId: string; serviceName: string; sessions: number; used: number; remaining: number }
export type PatientPackage = {
  id: string
  packageName: string
  items: SoldItem[]
  sessionsTotal: number
  sessionsUsed: number
  remaining: number
  price: number
  /** LAZ-69 — markdown at sale */
  discountShared?: number
  discountClinic?: number
  paidAmount: number
  /** مسئول دوره؛ `null` = سهم کلینیک */
  providerId: string | null
  providerName: string | null
  /** لغو دوره (فاز ۶) */
  canceledAt: string | null
  cancelReason: string | null
  createdAt: string
}
/** یک قسط از دفتر دریافتیِ دوره — `GET /patient-packages/[id]/payments`؛ `createdAt` = روزِ صندوق */
type PackagePayment = {
  id: string
  amount: number
  method: keyof typeof PAYMENT_METHOD_LABEL
  /** `refund` = استردادِ لغو دوره (فاز ۶) */
  kind?: "payment" | "refund"
  note: string | null
  /** کاربر حذف‌شده → `null` (leftJoin) */
  createdByName: string | null
  createdAt: string
}
export type CatalogPackage = { id: string; name: string; sessionsTotal: number; price: number }

/** روزِ صندوقِ یک ردیف (`YYYY-MM-DD` به وقت تهران) */
const dayOf = (iso: string) => tehranIsoDate(iso)
const showDay = (iso: string) => formatJalaliDayLong(dayOf(iso))

export function PackagesSection({
  packages,
  catalog,
  patientId,
  open,
  onOpenChange,
  onSaved,
}: {
  packages: PatientPackage[]
  catalog: CatalogPackage[]
  patientId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const canSell = useCan("management", "secretary", "sales")
  const active = packages.filter((p) => !p.canceledAt && p.remaining > 0)
  const past = packages.filter((p) => p.canceledAt || p.remaining <= 0)
  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex items-center justify-between px-[17px] py-[15px]">
        <div className="text-[13.5px] font-medium">دوره‌ها</div>
        {/* همان فهرست نقشِ `POST /api/v1/patient-packages` — برای لاین `403` می‌داد */}
        {canSell && (
          <ActivatePackageDialog
            open={open}
            onOpenChange={onOpenChange}
            patientId={patientId}
            catalog={catalog}
            onSaved={onSaved}
          />
        )}
      </div>
      <div className="flex flex-col gap-[10px] px-[17px] pb-[17px]">
        {packages.length === 0 && (
          <div className="rounded-xl border border-dashed p-6 text-center text-[12px] text-muted-foreground">
            دوره‌ای خریداری نشده است
          </div>
        )}
        {active.map((p) => (
          <PackageCard key={p.id} p={p} onSaved={onSaved} />
        ))}
        {past.length > 0 && (
          <details className="group rounded-xl border">
            <summary className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl px-[13px] text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span>دوره‌های گذشته</span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {toPersianDigits(String(past.length))}
              </span>
            </summary>
            <div className="flex flex-col gap-[10px] p-[10px]">
              {past.map((p) => (
                <PackageCard key={p.id} p={p} onSaved={onSaved} />
              ))}
            </div>
          </details>
        )}
      </div>
    </section>
  )
}

/** کارت یک دوره: مسئول، پیشرفت پرداخت، جلسه‌های هر خدمت و فهرست دریافتی‌ها */
function PackageCard({ p, onSaved }: { p: PatientPackage; onSaved: () => void }) {
  // فهرست دریافتی‌ها `management/secretary/sales` است — نقش «لاین» دوره را می‌بیند
  // ولی روی `GET .../payments` `403` می‌گیرد
  const canSeePayments = useCan("management", "secretary", "sales")
  const canCancel = useCan("management")
  const pct = p.price > 0 ? Math.min(100, Math.round((p.paidAmount / p.price) * 100)) : 0
  return (
    <div className="rounded-[12px] bg-muted">
      <div className="flex flex-wrap items-start gap-x-[12px] gap-y-[8px] px-[13px] py-[11px]">
        <div className="min-w-0 flex-1 basis-[160px]">
          <div className="text-[13px] font-medium">{p.packageName}</div>
          <div className="text-[11.5px] text-muted-foreground">
            {p.providerName ? `مسئول: ${p.providerName}` : "سهم کلینیک"}
          </div>
        </div>
        {p.canceledAt ? (
          <span
            title={p.cancelReason ?? undefined}
            className="flex-none rounded-full bg-status-canceled/14 px-[10px] py-[4px] text-[11px] font-medium text-status-canceled-fg"
          >
            لغو شده
          </span>
        ) : p.remaining === 0 ? (
          <span className="flex-none rounded-full bg-status-canceled/14 px-[10px] py-[4px] text-[11px] font-medium text-status-canceled-fg">
            تمام شد
          </span>
        ) : (
          <span className="flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground">
            {toPersianDigits(String(p.remaining))} جلسه مانده
          </span>
        )}
      </div>
      <div className="px-[13px] pb-[10px]">
        <div
          role="progressbar"
          aria-label="پرداخت دوره"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-[6px] overflow-hidden rounded-full bg-background"
        >
          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-[5px] text-[11.5px] text-muted-foreground">
          {formatRial(p.paidAmount)} از {formatRial(p.price)} پرداخت شده
        </div>
        {!canSeePayments && (
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            جزئیات دریافتی فقط برای پذیرش، فروش و مدیریت است.
          </p>
        )}
      </div>
      <ul className="flex flex-col gap-[3px] px-[13px] pb-[10px] text-[11.5px]">
        {p.items.map((i) => (
          <li key={i.serviceId}>
            {i.serviceName} — انجام‌شده {toPersianDigits(String(i.used))} · مانده{" "}
            {toPersianDigits(String(i.remaining))}
          </li>
        ))}
      </ul>
      {canSeePayments && <PackageInstallments patientPackage={p} onChanged={onSaved} />}
      {/* کلید شامل مبلغ دریافتی است تا پس از ثبت پرداخت فرم دوباره ساخته شود */}
      {canSeePayments && !p.canceledAt && (
        <div className="flex flex-wrap gap-[6px] border-t border-background/60 px-[13px] py-[8px]">
          {p.paidAmount < p.price && (
            <PayInstallmentDialog key={`${p.id}-${p.paidAmount}`} patientPackage={p} onSaved={onSaved} />
          )}
          {canCancel && <CancelPackageDialog patientPackage={p} onSaved={onSaved} />}
        </div>
      )}
    </div>
  )
}

/**
 * لغو دوره و استرداد (فاز ۶). پیشنهادِ استرداد = پولِ گرفته‌شده منهای ارزشِ
 * جلسه‌های انجام‌شده (همان تقسیمِ `sessionAmount`)؛ مدیر می‌تواند عوضش کند.
 */
function CancelPackageDialog({ patientPackage: p, onSaved }: { patientPackage: PatientPackage; onSaved: () => void }) {
  const usedValue = p.sessionsTotal > 0 ? Math.floor((p.price * p.sessionsUsed) / p.sessionsTotal) : 0
  const [open, setOpen] = React.useState(false)
  const [reason, setReason] = React.useState("")
  const [refund, setRefund] = React.useState("")
  // سقف استرداد پولِ **نقدیِ** واقعاً گرفته‌شده است (چک و نسیه نه) — از دفتر
  // دریافتی دوره، همان قاعدهٔ سرور
  const [cashIn, setCashIn] = React.useState<number | null>(null)

  function openDialog(next: boolean) {
    setOpen(next)
    if (!next) return
    setCashIn(null)
    apiFetch<PackagePayment[]>(`/api/v1/patient-packages/${p.id}/payments`)
      .then((rows) => {
        const cash = rows
          .filter((r) => r.kind !== "refund" && r.method !== "cheque" && r.method !== "credit")
          .reduce((sum, r) => sum + r.amount, 0)
        const cap = Math.min(cash, p.paidAmount)
        setCashIn(cap)
        setRefund(String(Math.max(0, cap - usedValue)))
      })
      .catch((e: Error) => toast.error(e.message))
  }
  const [method, setMethod] = React.useState("pos")
  const [pending, setPending] = React.useState(false)
  const amount = Number(toLatinDigits(refund)) || 0

  async function submit() {
    setPending(true)
    try {
      await apiFetch(`/api/v1/patient-packages/${p.id}/cancel`, {
        method: "POST",
        body: { reason: reason.trim(), refundAmount: amount, ...(amount > 0 ? { method } : {}) },
      })
      toast.success("دوره لغو شد")
      setOpen(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={openDialog}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-[30px] flex-none rounded-[9px] text-[11.5px] text-status-canceled-fg">
          لغو دوره
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>لغو «{p.packageName}»</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-[12.5px]">
          <p className="text-muted-foreground">
            دریافتی نقدی {cashIn === null ? "…" : formatRial(cashIn)} · ارزش{" "}
            {toPersianDigits(String(p.sessionsUsed))} جلسهٔ انجام‌شده {formatRial(usedValue)}. جلسه‌های انجام‌شده
            و درآمدشان دست نمی‌خورند.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`pc-reason-${p.id}`}>دلیل</Label>
            <Input id={`pc-reason-${p.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`pc-refund-${p.id}`}>مبلغ استرداد (ریال)</Label>
            <Input id={`pc-refund-${p.id}`} dir="ltr" value={refund} onChange={(e) => setRefund(e.target.value)} />
          </div>
          {amount > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor={`pc-method-${p.id}`}>روش استرداد</Label>
              <select
                id={`pc-method-${p.id}`}
                className="h-[38px] w-full rounded-[10px] border bg-background px-3"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {/* چک و نسیه پولی جابه‌جا نمی‌کنند؛ نقدی دیگر پذیرفته نیست */}
                {(["pos", "transfer"] as const).map((k) => (
                  <option key={k} value={k}>
                    {PAYMENT_METHOD_LABEL[k]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            className="text-status-canceled-fg"
            disabled={pending || cashIn === null || !reason.trim() || amount > cashIn || !Number.isInteger(amount)}
            onClick={submit}
          >
            {amount > 0 ? `لغو و استرداد ${formatRial(amount)}` : "لغو بدون استرداد"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** دریافتی‌های دوره — همیشه باز؛ مدیر هر ردیف را ویرایش یا حذف می‌کند */
function PackageInstallments({
  patientPackage,
  onChanged,
}: {
  patientPackage: PatientPackage
  onChanged: () => void
}) {
  const canEdit = useCan("management")
  const [rows, setRows] = React.useState<PackagePayment[] | null>(null)
  const [tick, setTick] = React.useState(0)
  const { id, paidAmount } = patientPackage

  React.useEffect(() => {
    apiFetch<PackagePayment[]>(`/api/v1/patient-packages/${id}/payments`)
      .then(setRows)
      .catch((e: Error) => toast.error(e.message))
  }, [id, paidAmount, tick])

  // پس از هر تغییر هم فهرست هم دوره‌ها (پیشرفت پرداخت) دوباره خوانده می‌شود
  const changed = () => {
    setTick((t) => t + 1)
    onChanged()
  }

  if (!rows) {
    return <div className="px-[13px] pb-[11px] text-[11px] text-muted-foreground">در حال بارگذاری…</div>
  }
  if (!rows.length) {
    return <div className="px-[13px] pb-[11px] text-[11px] text-muted-foreground">دریافتی ثبت نشده است</div>
  }
  // ماندهٔ پس از هر قسط — جمعِ دونده قبل از رندر حساب می‌شود (قاعدهٔ `lint` کامپایلر `React`)
  const paidUpTo: number[] = []
  rows.reduce((sum, r) => {
    const next = sum + (r.kind === "refund" ? -r.amount : r.amount)
    paidUpTo.push(next)
    return next
  }, 0)
  return (
    <ul className="flex flex-col gap-[8px] border-t border-background/60 px-[13px] py-[10px]">
      {rows.map((r, i) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-[10px] gap-y-[2px] text-[11.5px]">
          <span className="w-[92px] flex-none text-muted-foreground">{showDay(r.createdAt)}</span>
          <span className="flex-none font-medium">
            {r.kind === "refund" ? `استرداد −${formatRial(r.amount)}` : formatRial(r.amount)}
          </span>
          <span className="min-w-0 flex-1 basis-[120px] truncate text-muted-foreground">
            {PAYMENT_METHOD_LABEL[r.method]}
            {r.createdByName && ` · ${r.createdByName}`}
            {r.note && ` · ${r.note}`}
          </span>
          <span className="flex-none text-muted-foreground">
            مانده {formatRial(Math.max(0, patientPackage.price - paidUpTo[i]))}
          </span>
          {canEdit && (
            <span className="flex flex-none gap-[2px]">
              <EditPaymentDialog patientPackage={patientPackage} payment={r} onSaved={changed} />
              {r.kind !== "refund" && !patientPackage.canceledAt && (
                <DeletePaymentDialog patientPackage={patientPackage} payment={r} onSaved={changed} />
              )}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** انتخاب‌گر تاریخ واقعی پرداخت + خطای سرور کنار همان فیلد */
function CashDayField({
  id,
  value,
  onChange,
  error,
  hint,
}: {
  id: string
  value: Date | null
  onChange: (d: Date | null) => void
  error: string | null
  hint?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>تاریخ واقعی پرداخت</Label>
      <JalaliDatePicker id={id} value={value} onChange={onChange} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs text-status-canceled-fg">
          {error}
        </p>
      )}
    </div>
  )
}

function MethodField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const options =
    value === "cash" ? (["cash", ...PAYMENT_ENTRY_METHODS] as const) : PAYMENT_ENTRY_METHODS
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>روش پرداخت</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((v) => (
            <SelectItem key={v} value={v}>
              {PAYMENT_METHOD_LABEL[v]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** ویرایش یک دریافتی (فقط مدیر) — فقط فیلدهای عوض‌شده می‌رود */
function EditPaymentDialog({
  patientPackage,
  payment: r,
  onSaved,
}: {
  patientPackage: PatientPackage
  payment: PackagePayment
  onSaved: () => void
}) {
  // استرداد یا دورهٔ لغوشده: مبلغ قفل است (سرور `409` می‌دهد)
  const locked = r.kind === "refund" || !!patientPackage.canceledAt
  const origDay = dayOf(r.createdAt)
  const [open, setOpen] = React.useState(false)
  const [amount, setAmount] = React.useState(String(r.amount))
  const [method, setMethod] = React.useState<string>(r.method)
  const [note, setNote] = React.useState(r.note ?? "")
  const [day, setDay] = React.useState<Date | null>(fromIsoDateOnly(origDay))
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      setAmount(String(r.amount))
      setMethod(r.method)
      setNote(r.note ?? "")
      setDay(fromIsoDateOnly(origDay))
      setError(null)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const patch: Record<string, unknown> = {}
    if (!locked && Number(amount) !== r.amount) patch.amount = Number(amount)
    if (method !== r.method) patch.method = method
    if (note.trim() !== (r.note ?? "")) patch.note = note.trim() || null
    const newDay = day ? toIsoDateOnly(day) : origDay
    if (newDay !== origDay) patch.cashDay = newDay
    if (Object.keys(patch).length === 0) return setOpen(false)
    if ("amount" in patch && !(Number(amount) > 0)) return setError("مبلغ باید بزرگ‌تر از صفر باشد")
    setPending(true)
    setError(null)
    try {
      await apiFetch(`/api/v1/patient-packages/${patientPackage.id}/payments/${r.id}`, {
        method: "PATCH",
        body: patch,
      })
      toast.success("دریافتی ویرایش شد")
      setOpen(false)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  const k = `pe-${r.id}`
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-[28px] rounded-[8px] px-2 text-[11px]">
          ویرایش
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ویرایش دریافتی</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {locked ? (
            <p className="text-xs text-muted-foreground">
              مبلغِ استرداد یا دورهٔ لغوشده عوض نمی‌شود؛ فقط روز، روش و توضیح.
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`${k}-amount`}>مبلغ (ریال)</Label>
              <Input
                id={`${k}-amount`}
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={amount}
                onChange={(e) => setAmount(toLatinDigits(e.target.value))}
                required
              />
            </div>
          )}
          <MethodField id={`${k}-method`} value={method} onChange={setMethod} />
          <div className="space-y-1.5">
            <Label htmlFor={`${k}-note`}>توضیح</Label>
            <Input id={`${k}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </div>
          <CashDayField id={`${k}-day`} value={day} onChange={setDay} error={error} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ذخیره…" : "ذخیره"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** حذف یک دریافتی (فقط مدیر) با تأیید */
function DeletePaymentDialog({
  patientPackage,
  payment: r,
  onSaved,
}: {
  patientPackage: PatientPackage
  payment: PackagePayment
  onSaved: () => void
}) {
  const [open, setOpen] = React.useState(false)
  const [pending, setPending] = React.useState(false)

  async function remove() {
    setPending(true)
    try {
      await apiFetch(`/api/v1/patient-packages/${patientPackage.id}/payments/${r.id}`, { method: "DELETE" })
      toast.success("دریافتی حذف شد")
      setOpen(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-[28px] rounded-[8px] px-2 text-[11px] text-status-canceled-fg"
        >
          حذف
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>حذف دریافتی</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          دریافتی {formatRial(r.amount)} ({showDay(r.createdAt)}) از «{patientPackage.packageName}» حذف شود؟
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            انصراف
          </Button>
          <Button variant="outline" className="text-status-canceled-fg" disabled={pending} onClick={remove}>
            {pending ? "در حال حذف…" : "حذف"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** فعال‌کردن دوره: کاتالوگ + تخفیف مشترک/کلینیک (LAZ-69؛ منشی و مدیر) */
function ActivatePackageDialog({
  open,
  onOpenChange,
  patientId,
  catalog,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  patientId: string
  catalog: CatalogPackage[]
  onSaved: () => void
}) {
  const router = useRouter()
  const canDiscount = useCan("management", "secretary")
  const [packageId, setPackageId] = React.useState("")
  const [discountShared, setDiscountShared] = React.useState("0")
  const [discountClinic, setDiscountClinic] = React.useState("0")
  const saleRequest = usePaymentRequest()
  const [pending, setPending] = React.useState(false)
  const selected = catalog.find((c) => c.id === packageId) ?? null
  const sharedNum = Number(toLatinDigits(discountShared)) || 0
  const clinicNum = Number(toLatinDigits(discountClinic)) || 0
  const salePrice = selected ? selected.price - sharedNum - clinicNum : 0
  const priceOk =
    !!selected &&
    Number.isInteger(sharedNum) &&
    Number.isInteger(clinicNum) &&
    sharedNum >= 0 &&
    clinicNum >= 0 &&
    salePrice > 0 &&
    sharedNum + clinicNum <= selected.price

  function handleOpenChange(next: boolean) {
    onOpenChange(next)
    if (!next) {
      setPackageId("")
      setDiscountShared("0")
      setDiscountClinic("0")
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!packageId) return toast.error("دوره را انتخاب کنید")
    if (!priceOk) return toast.error("تخفیف یا قیمت فروش نامعتبر است")
    setPending(true)
    try {
      // Typed discounts so untyped markdown default stays server-side for legacy callers
      const body: {
        patientId: string
        packageId: string
        discountShared?: number
        discountClinic?: number
        price?: number
      } = { patientId, packageId }
      if (canDiscount && (sharedNum > 0 || clinicNum > 0)) {
        body.discountShared = sharedNum
        body.discountClinic = clinicNum
      } else {
        body.price = selected!.price
      }
      await saleRequest("/api/v1/patient-packages", body)
      toast.success("دوره فعال شد", {
        action: { label: "ثبت نوبت", onClick: () => router.push(`/appointments?patient=${patientId}`) },
      })
      handleOpenChange(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-[34px] rounded-[10px] text-[12.5px]">
          فعال‌کردن دوره
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>فعال‌کردن دوره</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="sell-package">دوره</Label>
            {catalog.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                هنوز دوره‌ای تعریف نشده. از «دوره‌ها» در منو یک دوره بسازید.
              </p>
            ) : (
              <div id="sell-package" role="radiogroup" className="grid gap-2">
                {catalog.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={packageId === c.id}
                    onClick={() => {
                      setPackageId(c.id)
                      setDiscountShared("0")
                      setDiscountClinic("0")
                    }}
                    className={`flex items-center justify-between gap-3 rounded-[11px] border px-3 py-2.5 text-start text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-[44px] ${
                      packageId === c.id ? "border-primary bg-primary/[0.08] font-medium" : "border-input hover:bg-muted"
                    }`}
                  >
                    <span>
                      {c.name}
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        {toPersianDigits(String(c.sessionsTotal))} جلسه
                      </span>
                    </span>
                    <span className="tabular-nums">{formatRial(c.price)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {selected && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">قیمت کاتالوگ: {formatRial(selected.price)}</p>
              {canDiscount ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="sell-discount-shared">تخفیف مشترک (ریال)</Label>
                    <Input
                      id="sell-discount-shared"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={discountShared}
                      onChange={(e) => setDiscountShared(toLatinDigits(e.target.value))}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      پیش‌فرض markdown بدون تفکیک = مشترک
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sell-discount-clinic">تخفیف کلینیک (ریال)</Label>
                    <Input
                      id="sell-discount-clinic"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={discountClinic}
                      onChange={(e) => setDiscountClinic(toLatinDigits(e.target.value))}
                    />
                  </div>
                  <p className="text-sm tabular-nums" aria-live="polite">
                    قیمت فروش: {formatRial(Math.max(0, salePrice))}
                  </p>
                </>
              ) : (
                <p className="text-sm tabular-nums">قیمت فروش: {formatRial(selected.price)}</p>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            درآمد این دوره جلسه‌به‌جلسه شناسایی می‌شود؛ همین حالا چیزی به تسویهٔ ماه اضافه نمی‌شود.
          </p>
          <DialogFooter>
            <Button type="submit" disabled={pending || !priceOk}>
              {pending ? "در حال ثبت…" : "فعال‌کردن"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PayInstallmentDialog({
  patientPackage,
  onSaved,
}: {
  patientPackage: PatientPackage
  onSaved: () => void
}) {
  const [open, setOpen] = React.useState(false)
  // مبلغِ **همین قسط** ثبت می‌شود؛ هر قسط یک ردیفِ دفتر با روز صندوق و روش است
  const [amount, setAmount] = React.useState("")
  const [method, setMethod] = React.useState("pos")
  const [day, setDay] = React.useState<Date | null>(() => tehranNow())
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const remainingDebt = patientPackage.price - patientPackage.paidAmount
  const paymentRequest = usePaymentRequest()

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!amount || Number(amount) <= 0) return toast.error("مبلغ قسط را وارد کنید")
    const picked = day ? toIsoDateOnly(day) : null
    setPending(true)
    setError(null)
    try {
      await paymentRequest(`/api/v1/patient-packages/${patientPackage.id}/payments`, {
        amount: Number(amount),
        method,
        // امروز = خالی (سرور خودش امروز را می‌گذارد)
        ...(picked && picked !== toIsoDateOnly(tehranNow()) ? { cashDay: picked } : {}),
      })
      toast.success("قسط ثبت شد")
      setOpen(false)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-[30px] flex-none rounded-[9px] text-[11.5px]">
          ثبت پرداخت
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ثبت پرداخت دوره</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {patientPackage.packageName} — بدهی فعلی {formatRial(remainingDebt)}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="pay-amount">مبلغ این قسط (ریال)</Label>
            <Input
              id="pay-amount"
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={amount}
              onChange={(e) => setAmount(toLatinDigits(e.target.value))}
              required
            />
            <button
              type="button"
              onClick={() => setAmount(String(remainingDebt))}
              className="rounded text-xs text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              کل بدهی ({formatRial(remainingDebt)})
            </button>
          </div>
          <MethodField id="pay-method" value={method} onChange={setMethod} />
          <CashDayField
            id="pay-day"
            value={day}
            onChange={setDay}
            error={error}
            hint="منشی فقط امروز یا روز باز قبلی را می‌تواند بزند"
          />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : "ثبت"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * همان بخشِ دوره‌ها برای صفحهٔ ویزیت (۲۰۲۶-۱۰-۱۷، درخواست مالک): پذیرش و صندوق از
 * ویزیت کار می‌کنند و برای فعال‌کردن دوره یا ثبت پرداخت نباید به پرونده بروند.
 * داده‌اش را خودش می‌خواند؛ `onChanged` به ویزیت خبر می‌دهد تا ماندهٔ جلسه تازه شود.
 */
export function PatientPackagesPanel({ patientId, onChanged }: { patientId: string; onChanged?: () => void }) {
  const [packages, setPackages] = React.useState<PatientPackage[]>([])
  const [catalog, setCatalog] = React.useState<CatalogPackage[]>([])
  const [open, setOpen] = React.useState(false)
  const canSell = useCan("management", "secretary", "sales")

  const reload = React.useCallback(() => {
    apiFetch<PatientPackage[]>(`/api/v1/patient-packages?patient=${patientId}`)
      .then(setPackages)
      .catch((e: Error) => toast.error(e.message))
  }, [patientId])

  React.useEffect(() => {
    reload()
  }, [reload])

  React.useEffect(() => {
    if (!canSell) return
    apiFetch<CatalogPackage[]>("/api/v1/packages")
      .then(setCatalog)
      .catch((e: Error) => toast.error(e.message))
  }, [canSell])

  return (
    <PackagesSection
      packages={packages}
      catalog={catalog}
      patientId={patientId}
      open={open}
      onOpenChange={setOpen}
      onSaved={() => {
        reload()
        onChanged?.()
      }}
    />
  )
}
