"use client"

// پنل پزشک حین ویزیت (طرح `4a`) — از روی کارت پورت شده.
//
// چیدمان کارت: بنر بیمار تمام‌عرض بالا، بعد دو ستون — ستون کار سمت راست
// (خدمت این نوبت، کاری که همین حالا اضافه شد، نوار جمع و پایان ویزیت) و ستون
// زمینه سمت چپ ۳۵۲ پیکسل (شیفت، صف امروز، سوابق بیمار، بیمار بعدی).
//
// دو چیزِ طرح عمداً ساخته نشد چون پشتوانهٔ داده ندارند و ساختنشان یعنی جعل:
// «تغییر خدمت» (`PATCH /appointments/:id` فیلد `serviceId` ندارد) و
// «ذخیرهٔ پیش‌نویس». حذفِ ردیفِ اضافه‌شده از v1.30 هست:
// `DELETE /service-records/:id` مصرفی و یادآوری و جلسهٔ دوره را هم برمی‌گرداند.
import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { toast } from "sonner"

import { apiFetch, ApiError } from "@/components/fetcher"
import { OverPriceDialog } from "@/components/over-price-dialog"
import { CompletePatientFileDialog } from "@/components/complete-patient-file-dialog"
import { checkOverPrice, OVER_PRICE_CODE } from "@/lib/over-price"
import { EmptyState, PageHeader, Skeleton } from "@/components/design-bits"
import { PatientPackagesPanel } from "@/app/(app)/patients/[id]/packages-section"
import { PhotoGallery } from "@/components/photo-gallery"
import { formatRial } from "@/components/money"
import { useCan } from "@/components/session-context"
import { formatJalali, formatTehranTime, tehranIsoDate } from "@/lib/date"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { PARTIAL_FILE_LABEL, PARTIAL_FILE_LOCK_MESSAGE } from "@/lib/patient-file"
import { nextInQueue, queueOrder } from "@/lib/visit"
import type { VisitRow, VisitsResponse } from "@/lib/visit-types"
import { Stethoscope } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  HistoryLine,
  PatientBanner,
  QueueLine,
  SectionCard,
  type HistoryRow,
} from "./visit-bits"
import type { CategoryNode } from "@/lib/service-categories"
import { ServicePicker, type OpenPackage, type PickChoice } from "./service-picker"

type Service = {
  id: string
  name: string
  lineId: string
  defaultPrice: number
  active: boolean
  lineActive: boolean
  category?: string | null
  categoryId?: string | null
  usageCount?: number
}

/** `useSearchParams` بدون مرز `Suspense` هنگام `build` خطا می‌دهد */
export function VisitView() {
  return (
    <React.Suspense fallback={<Skeleton className="m-7 h-72" />}>
      <VisitPanel />
    </React.Suspense>
  )
}

/**
 * ردیف خدمتِ ثبت‌شده با حذفِ دومرحله‌ای (v1.30). رکوردِ تأییدشده دکمه ندارد —
 * سرور هم برای غیرمدیر ردش می‌کند؛ اینجا فقط کشیده نمی‌شود تا به `403` نخورد.
 */
function RecordLine({
  record,
  busy,
  canPrice,
  canDiscount,
  catalogPrice,
  onRemove,
  onNote,
  onPrice,
}: {
  record: VisitRow["records"][number]
  busy: boolean
  canPrice: boolean
  /** LAZ-67: تخفیف مشترک + کلینیک — منشی و مدیر */
  canDiscount: boolean
  /** Current catalog defaultPrice for over-price guard */
  catalogPrice: number
  onRemove: (id: string) => void
  onNote: (id: string, note: string) => Promise<void>
  onPrice: (
    id: string,
    amount: number,
    discountShared: number,
    discountClinic: number,
    overPriceExplanation?: string,
  ) => Promise<void>
}) {
  const [arm, setArm] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const [priceOpen, setPriceOpen] = React.useState(false)
  const [amount, setAmount] = React.useState(String(record.amount))
  const [discountShared, setDiscountShared] = React.useState(
    String(record.discountShared ?? 0),
  )
  const [discountClinic, setDiscountClinic] = React.useState(
    String(record.discountClinic ?? record.discount ?? 0),
  )
  const [pricing, setPricing] = React.useState(false)
  const [overPriceOpen, setOverPriceOpen] = React.useState(false)
  const [overPriceExplanation, setOverPriceExplanation] = React.useState("")

  async function commitPrice(explanation?: string) {
    setPricing(true)
    try {
      await onPrice(
        record.id,
        Number(toLatinDigits(amount)) || 0,
        Number(toLatinDigits(discountShared)) || 0,
        Number(toLatinDigits(discountClinic)) || 0,
        explanation,
      )
      setOverPriceOpen(false)
      setPriceOpen(false)
    } catch (e) {
      const err = e as ApiError
      if (err instanceof ApiError && err.code === OVER_PRICE_CODE) {
        setOverPriceOpen(true)
        return
      }
      throw e
    } finally {
      setPricing(false)
    }
  }

  async function savePrice() {
    const entered = Number(toLatinDigits(amount)) || 0
    const check = checkOverPrice(entered, catalogPrice, overPriceExplanation)
    if (check.over && !check.explanationOk) {
      setOverPriceOpen(true)
      return
    }
    await commitPrice(check.over ? overPriceExplanation : undefined)
  }

  async function submit() {
    const text = draft.trim()
    if (!text) return
    setSaving(true)
    try {
      await onNote(record.id, text)
      setDraft("")
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="rounded-[13px] bg-muted px-[14px] py-[12px]">
      <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate text-[12.5px]">
        {record.serviceName}
        <span className="text-muted-foreground"> · {record.providerName}</span>
      </span>
      {!record.confirmed && (
        <span className="flex-none rounded-full bg-status-noshow/12 px-[9px] py-[3px] text-[10.5px] font-medium text-status-noshow-fg">
          منتظر تأیید پذیرش
        </span>
      )}
      {canPrice ? (
        // مبلغ خودش دکمهٔ ویرایش است — بدون این، خدمتی که پزشک ثبت نکرده با
        // قیمتِ پیش‌فرضِ خدمت (اغلب صفر) در پرونده می‌ماند و راهی جز حذف نداشت
        <button
          type="button"
          onClick={() => setPriceOpen((v) => !v)}
          className="flex-none rounded-[8px] px-[6px] py-[3px] text-[12.5px] tabular-nums underline decoration-dotted underline-offset-4 transition-colors hover:bg-primary/10"
          title="ویرایش مبلغ"
        >
          {formatRial(record.amount - record.discount)}
        </button>
      ) : (
        <span className="flex-none text-[12.5px] tabular-nums">
          {formatRial(record.amount - record.discount)}
        </span>
      )}
      {!record.confirmed &&
        (arm ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRemove(record.id)}
            onBlur={() => setArm(false)}
            className="flex-none rounded-[8px] bg-status-canceled/14 px-[10px] py-[5px] text-[11px] font-medium text-status-canceled-fg transition-colors hover:bg-status-canceled/25 disabled:opacity-50"
          >
            مطمئنم، حذف شود
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setArm(true)}
            aria-label={`حذف ${record.serviceName}`}
            className="flex-none rounded-[8px] px-[8px] py-[5px] text-[11px] text-muted-foreground transition-colors hover:bg-status-canceled/10 hover:text-status-canceled-fg disabled:opacity-50"
          >
            حذف
          </button>
        ))}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex-none rounded-[8px] px-[8px] py-[5px] text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {record.note ? "توضیحات ✓" : "توضیحات"}
        </button>
      </div>

      {priceOpen && canPrice && (
        <div className="mt-[10px] flex flex-wrap items-end gap-[8px] border-t pt-[10px]">
          <label className="text-[11px] text-muted-foreground">
            مبلغ (ریال)
            <input
              dir="ltr"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-[4px] block h-[34px] w-[130px] rounded-[9px] border bg-background px-[8px] text-[12.5px] tabular-nums"
            />
          </label>
          {canDiscount && (
            <>
              <label className="text-[11px] text-muted-foreground">
                تخفیف مشترک (ریال)
                <input
                  dir="ltr"
                  inputMode="numeric"
                  value={discountShared}
                  onChange={(e) => setDiscountShared(e.target.value)}
                  className="mt-[4px] block h-[34px] w-[130px] rounded-[9px] border bg-background px-[8px] text-[12.5px] tabular-nums"
                />
              </label>
              <label className="text-[11px] text-muted-foreground">
                تخفیف کلینیک (ریال)
                <input
                  dir="ltr"
                  inputMode="numeric"
                  value={discountClinic}
                  onChange={(e) => setDiscountClinic(e.target.value)}
                  className="mt-[4px] block h-[34px] w-[130px] rounded-[9px] border bg-background px-[8px] text-[12.5px] tabular-nums"
                />
              </label>
            </>
          )}
          <button
            type="button"
            disabled={pricing}
            onClick={() => void savePrice()}
            className="h-[34px] rounded-[9px] bg-primary px-[14px] text-[12px] font-medium text-primary-foreground disabled:opacity-50"
          >
            {pricing ? "…" : "ثبت مبلغ"}
          </button>
          <span className="w-full text-[10.5px] text-muted-foreground">
            خالص این خدمت:{" "}
            {formatRial(
              Math.max(
                0,
                (Number(toLatinDigits(amount)) || 0) -
                  (Number(toLatinDigits(discountShared)) || 0) -
                  (Number(toLatinDigits(discountClinic)) || 0),
              ),
            )}
            {" · "}مشترک از پایهٔ درصد؛ کلینیک از سهم کلینیک.
          </span>
        </div>
      )}

      <OverPriceDialog
        open={overPriceOpen}
        catalogAmount={catalogPrice}
        enteredAmount={Number(toLatinDigits(amount)) || 0}
        pending={pricing}
        initialExplanation={overPriceExplanation}
        onCancel={() => setOverPriceOpen(false)}
        onConfirm={(text) => {
          setOverPriceExplanation(text)
          void commitPrice(text)
        }}
      />

      {/* دفترِ الحاقی: پزشک و منشی هر دو اضافه می‌کنند، هیچ‌کدام پاک نمی‌کند */}
      {open && (
        <div className="mt-[10px] space-y-[8px] border-t pt-[10px]">
          {record.note ? (
            <p className="whitespace-pre-wrap rounded-[10px] bg-background px-[11px] py-[9px] text-[11.5px] leading-6">
              {record.note}
            </p>
          ) : (
            <p className="text-[11px] text-muted-foreground">هنوز توضیحی ثبت نشده</p>
          )}
          <Textarea
            value={draft}
            maxLength={1000}
            disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="توضیح تازه — نام و تاریخ شما خودکار ثبت می‌شود"
            className="text-[12px]"
          />
          <Button
            type="button"
            variant="outline"
            disabled={saving || !draft.trim()}
            onClick={() => void submit()}
            className="h-[32px] rounded-[9px] px-[12px] text-[11.5px]"
          >
            {saving ? "در حال ثبت…" : "افزودن توضیح"}
          </Button>
        </div>
      )}
    </li>
  )
}

function VisitPanel() {
  const [rows, setRows] = React.useState<VisitRow[]>([])
  const [services, setServices] = React.useState<Service[]>([])
  const [categories, setCategories] = React.useState<CategoryNode[]>([])
  const [history, setHistory] = React.useState<{
    id: string
    rows: HistoryRow[]
    error: string | null
  }>({ id: "", rows: [], error: null })
  const [loading, setLoading] = React.useState(true)
  /** شکست بار روز ≠ «کسی داخل نیست» */
  const [visitsError, setVisitsError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [completeOpen, setCompleteOpen] = React.useState(false)
  const [lines, setLines] = React.useState<{ id: string; name: string }[]>([])
  /** انتخاب‌گر خدمت؛ `confirmId` یعنی مستقیم پرسشِ «از دوره کم شود؟» */
  const [picker, setPicker] = React.useState<{ open: boolean; confirmId: string | null }>({
    open: false,
    confirmId: null,
  })
  /** دوره‌های بازِ بیمارِ فعلی — فقط برای برچسب و پرسش؛ کسر از دوره همیشه صریح است */
  const [openPackages, setOpenPackages] = React.useState<{
    patientId: string
    rows: OpenPackage[]
    error: string | null
  }>({ patientId: "", rows: [], error: null })
  const [now, setNow] = React.useState(0)
  const params = useSearchParams()
  /**
   * `?day=` برای بازکردنِ نوبتِ روزِ دیگر از صفحهٔ نوبت‌ها (۲۰۲۶-۰۸-۱۷).
   * بدون آن این پنل همیشه امروز را می‌خواند و نوبتِ فردا یا دیروز پیدا نمی‌شد.
   * پیش‌فرض امروز است، پس مسیرهای قبلی («روزِ من» و «جریان امروز») عوض نشدند.
   */
  const day = params.get("day") ?? tehranIsoDate(new Date())

  const load = React.useCallback(() => {
    apiFetch<VisitsResponse>(`/api/v1/visits?day=${day}`)
      .then((r) => {
        setRows(r.rows)
        setVisitsError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setVisitsError(e.message)
        setRows([])
      })
      .finally(() => setLoading(false))
  }, [day])

  React.useEffect(() => {
    load()
    // `all=1` عمدی است: نوبتی که دیروز با خدمتی رزرو شده و امروز آن خدمت
    // بایگانی شده، باید هنوز «انجام شد» بخورد. فهرستِ **افزودن** پایین‌تر فقط
    // فعال‌ها را نشان می‌دهد
    apiFetch<Service[]>("/api/v1/services?all=1&stats=1")
      .then(setServices)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<CategoryNode[]>("/api/v1/service-categories")
      .then(setCategories)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<{ id: string; name: string }[]>("/api/v1/lines")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
  }, [load])

  // ساعت دیواری فقط برای «چند دقیقه داخل است»؛ `Date.now()` هنگام رندر ممنوع است
  React.useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])

  // «روزِ من» با `?appointment=` مستقیم یک مراجع را باز می‌کند؛ بدون آن، همان
  // کسی که داخل ویزیت است. پارامتر فقط انتخاب صفحه است، نه تغییری در `API`.
  const picked = params.get("appointment")
  /**
   * ⚠️ وقتی `?appointment=` هست ولی آن نوبت در فهرست نیست، **هیچ برگشتی به
   * بیمارِ داخلِ ویزیت نباید بشود.** پیش از این می‌شد: لینکِ کهنه یا لینکِ
   * روزِ دیگر، پروندهٔ کسِ دیگری را باز می‌کرد و هیچ نشانه‌ای هم نمی‌داد.
   * روی یک پنلِ درمان خطر واقعی است — «خدمت افزودم» روی بیمار اشتباه.
   * لینک که کسی را نام برد، یا همان کس، یا هیچ‌کس.
   */
  const pickedRow = picked ? (rows.find((r) => r.id === picked) ?? null) : null
  const pickedMissing = Boolean(picked) && !pickedRow
  const current = picked ? pickedRow : (rows.find((r) => r.status === "in_visit") ?? null)
  const next = nextInQueue(rows)
  const patientId = current?.patient?.id ?? null

  // سوابق فقط وقتی معنا دارد که بیمارش را ببینیم (نقش «لاین» ممکن است نبیند).
  // شناسهٔ صاحبِ سوابق کنارشان ذخیره می‌شود تا سابقهٔ بیمار قبلی یک لحظه هم زیر
  // نام بیمار بعدی دیده نشود؛ `setState` در بدنهٔ `effect` هم `lint` را می‌شکند
  React.useEffect(() => {
    if (!patientId) return
    let stale = false
    apiFetch<{ rows: HistoryRow[] }>(`/api/v1/patients/${patientId}/history`)
      .then((r) => !stale && setHistory({ id: patientId, rows: r.rows, error: null }))
      .catch((e: Error) => !stale && setHistory({ id: patientId, rows: [], error: e.message }))
    return () => {
      stale = true
    }
  }, [patientId])
  const historyRows = history.id === patientId ? history.rows : []
  const historyError = history.id === patientId ? history.error : null

  // `rows` در وابستگی‌هاست تا بعد از هر ثبت، ماندهٔ دوره تازه شود؛ `picker.open` هم
  // تا هر بار که دیالوگ باز می‌شود دوره‌ها تازه خوانده شوند
  React.useEffect(() => {
    if (!patientId) return
    let stale = false
    apiFetch<OpenPackage[]>(`/api/v1/patient-packages?patient=${patientId}&open=1`)
      .then((r) => !stale && setOpenPackages({ patientId, rows: r, error: null }))
      .catch((e: Error) => !stale && setOpenPackages({ patientId, rows: [], error: e.message }))
    return () => {
      stale = true
    }
  }, [patientId, rows, picker.open])
  const packagesError =
    openPackages.patientId === patientId ? openPackages.error : null
  const packageFor = React.useCallback(
    (serviceId: string) => {
      // بارگذاری شکست‌خورده ≠ «دوره‌ای نیست» — تا retry، کسر از دوره پیشنهاد نمی‌شود
      if (openPackages.patientId !== patientId || openPackages.error) return null
      return (
        openPackages.rows.find((p) => p.items.some((i) => i.serviceId === serviceId && i.remaining > 0)) ??
        null
      )
    },
    [openPackages, patientId],
  )

  /**
   * خدمتِ خودِ نوبت یا خدمتِ اضافه‌شده — هر دو به همین نوبت می‌چسبند (`4a`).
   * کسر از دوره فقط با `patientPackageId` صریح؛ وگرنه ثبتِ نقدیِ همیشگی.
   */
  const addService = React.useCallback(
    async ({ serviceId, patientPackageId }: PickChoice): Promise<boolean> => {
      const service = services.find((s) => s.id === serviceId)
      if (!current || !service) return false
      if (!current.provider) return toast.error("این نوبت ارائه‌دهنده ندارد"), false
      if (!current.patient) return toast.error("دسترسی به این پرونده ندارید"), false
      if (current.patient.fileStatus === "partial") {
        toast.error(PARTIAL_FILE_LOCK_MESSAGE)
        setCompleteOpen(true)
        return false
      }
      // بدون فهرست معتبر دوره، ثبت نقدی می‌تواند جلسهٔ دوره را اشتباه نقدی کند
      if (packagesError) {
        toast.error("دوره‌های بیمار بارگذاری نشد — اول دوباره تلاش کنید")
        return false
      }
      setBusy(true)
      try {
        // T-19: مراجع خود لاین — کلاینت هم صفر می‌فرستد؛ سرور دوباره اجبار می‌کند
        const amount = current.ownLineClient ? 0 : service.defaultPrice
        await apiFetch("/api/v1/service-records", {
          method: "POST",
          body: {
            patientId: current.patient.id,
            serviceId: service.id,
            providerId: current.provider.id,
            lineId: service.lineId,
            appointmentId: current.id,
            performedAt: new Date().toISOString(),
            ...(patientPackageId ? { patientPackageId } : { amount }),
          },
        })
        load()
        toast.success(patientPackageId ? "جلسهٔ دوره ثبت شد" : "خدمت به این ویزیت اضافه شد")
        return true
      } catch (e) {
        const message = (e as Error).message
        toast.error(message)
        if (message.includes("نیمه‌باز") || message.includes(PARTIAL_FILE_LABEL)) setCompleteOpen(true)
        return false
      } finally {
        setBusy(false)
      }
    },
    [current, services, load, packagesError],
  )

  const setStatus = React.useCallback(
    async (status: "in_visit" | "done", message: string) => {
      if (!current) return
      if (status === "in_visit" && current.patient?.fileStatus === "partial") {
        toast.error(PARTIAL_FILE_LOCK_MESSAGE)
        setCompleteOpen(true)
        return
      }
      setBusy(true)
      try {
        await apiFetch(`/api/v1/appointments/${current.id}`, { method: "PATCH", body: { status } })
        load()
        toast.success(message)
      } catch (e) {
        const messageText = (e as Error).message
        toast.error(messageText)
        if (messageText.includes("نیمه‌باز") || messageText.includes(PARTIAL_FILE_LABEL)) {
          setCompleteOpen(true)
        }
      } finally {
        setBusy(false)
      }
    },
    [current, load],
  )

  const endVisit = () => setStatus("done", "ویزیت تمام شد و به صندوق رفت")
  const startVisit = () => setStatus("in_visit", "ویزیت شروع شد")

  /**
   * شرح ویزیت (v1.40) — سرور سربرگِ نام و تاریخ می‌زند و **ته** دفتر اضافه
   * می‌کند، پس پزشک و منشی روی یک رکورد متنِ هم را پاک نمی‌کنند.
   */
  /**
   * ثبت مبلغ روی خدمتِ همین ویزیت (v1.51).
   *
   * تا پیش از این، خدمتی که پزشک ثبت نکرده بود و منشی اضافه می‌کرد **قیمتِ
   * پیش‌فرضِ خدمت** می‌گرفت — برای «خدمت متفرقه» صفر — و ویزیت با صفر ریال به
   * صندوق می‌رفت. سرور گاردهای پول را دارد (دورهٔ بسته، جلسهٔ دوره، تخفیفِ
   * بیش از مبلغ)؛ اینجا فقط فرم است.
   */
  // قیمت‌گذاری کارِ پذیرش و مدیریت است؛ پزشک عددِ تأییدشده را عوض نمی‌کند
  // (سرور هم همین را می‌گوید — اینجا فقط دکمه کشیده نمی‌شود تا به `403` نخورد)
  const canPrice = useCan("management", "secretary")
  const canDiscount = useCan("management", "secretary")

  const setPrice = React.useCallback(
    async (
      recordId: string,
      amount: number,
      discountShared: number,
      discountClinic: number,
      overPriceExplanation?: string,
    ) => {
      try {
        await apiFetch(`/api/v1/service-records/${recordId}`, {
          method: "PATCH",
          body: {
            amount,
            discountShared,
            discountClinic,
            ...(overPriceExplanation ? { overPriceExplanation } : {}),
          },
        })
        load()
        toast.success("مبلغ ثبت شد")
      } catch (e) {
        const err = e as ApiError
        if (err instanceof ApiError && err.code === OVER_PRICE_CODE) throw err
        toast.error(err.message)
        throw err
      }
    },
    [load],
  )

  const appendNote = React.useCallback(
    async (recordId: string, note: string) => {
      try {
        await apiFetch(`/api/v1/service-records/${recordId}`, { method: "PATCH", body: { note } })
        load()
        toast.success("توضیح ثبت شد")
      } catch (e) {
        toast.error((e as Error).message)
        throw e
      }
    },
    [load],
  )

  /** حذفِ ردیفِ اشتباه (v1.30) — سرور مصرفی و یادآوری و جلسهٔ دوره را برمی‌گرداند */
  const removeRecord = React.useCallback(
    async (recordId: string) => {
      setBusy(true)
      try {
        await apiFetch(`/api/v1/service-records/${recordId}`, { method: "DELETE" })
        load()
        toast.success("خدمت حذف شد و اثرش برگشت")
      } catch (e) {
        toast.error((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  if (loading) return <Skeleton className="m-7 h-72" />

  if (visitsError && rows.length === 0) {
    return (
      <div className="flex flex-col">
        <PageHeader eyebrow={formatJalali(new Date(), "EEEE d MMMM")} title="ویزیت" />
        <div role="alert" className="flex flex-col items-center gap-3 px-[26px] py-16 text-center">
          <p className="text-[13.5px] font-medium">ویزیت‌های این روز بارگذاری نشد</p>
          <p className="max-w-md text-[12px] text-muted-foreground">{visitsError}</p>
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
      </div>
    )
  }

  if (!current) {
    return (
      <div className="flex flex-col">
        <PageHeader eyebrow={formatJalali(new Date(), "EEEE d MMMM")} title="ویزیت" />
        <EmptyState icon={Stethoscope}>
          {pickedMissing
            ? "این نوبت در فهرست این روز نیست — شاید روزش فرق دارد یا بسته شده"
            : next
              ? `کسی داخل نیست — بعدی: ${next.patient?.name ?? "رزرو"}`
              : "کسی داخل ویزیت نیست"}
        </EmptyState>
      </div>
    )
  }

  const inVisit = current.status === "in_visit"
  const ownLineClient = Boolean(current.ownLineClient)
  // خدمتِ خودِ نوبت وقتی «انجام شد» می‌شود که رکوردی با همان خدمت ثبت شده باشد.
  // مقایسه با شناسه است نه نام (v1.30): دو خدمت هم‌نام حالتِ غلط می‌ساختند
  const bookedDone = current.records.some((r) => r.serviceId === current.service.id)
  const bookedService = services.find((s) => s.id === current.service.id) ?? null
  const extras = current.extraServices ?? []
  const pkgRows = openPackages.patientId === patientId ? openPackages.rows : []
  const sessionsLeft = pkgRows.reduce((n, p) => n + p.items.reduce((m, i) => m + i.remaining, 0), 0)
  // v2.06 / T-19: مراجع خود لاین بدون رکورد خدمت هم تمام می‌شود
  const needsServiceToEnd = inVisit && current.records.length === 0 && !ownLineClient
  /** خدمتِ نوبت یا همراه: در دوره هست؟ پرسش؛ وگرنه ثبتِ نقدیِ همیشگی */
  const markDone = (serviceId: string) => {
    if (packagesError) {
      toast.error("دوره‌های بیمار بارگذاری نشد — اول دوباره تلاش کنید")
      return
    }
    if (packageFor(serviceId)) setPicker({ open: true, confirmId: serviceId })
    else void addService({ serviceId })
  }
  const queue = queueOrder(rows.filter((r) => r.status !== "canceled"))

  const partialFile = current.patient?.fileStatus === "partial"

  return (
    <div className="flex flex-col gap-4 px-4 py-4 sm:px-[26px] sm:py-[22px]">
      <PatientBanner row={current} now={now} />
      {ownLineClient && (
        <div
          role="status"
          className="rounded-[14px] border border-secondary bg-secondary/40 px-4 py-3 text-[12.5px] text-secondary-foreground"
        >
          مراجع خود لاین — بدون هزینه. پایان ویزیت بدون ثبت خدمت مجاز است؛ اگر خدمتی
          اضافه شود مبلغش صفر می‌ماند.
        </div>
      )}
      {packagesError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border bg-card px-4 py-3 text-[12.5px]"
        >
          <span>دوره‌های بیمار بارگذاری نشد: {packagesError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (!patientId) return
              setOpenPackages({ patientId, rows: [], error: null })
              apiFetch<OpenPackage[]>(`/api/v1/patient-packages?patient=${patientId}&open=1`)
                .then((r) => setOpenPackages({ patientId, rows: r, error: null }))
                .catch((e: Error) => setOpenPackages({ patientId, rows: [], error: e.message }))
            }}
          >
            تلاش دوباره
          </Button>
        </div>
      )}
      {partialFile && current.patient && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-booked/40 bg-status-booked-bg px-4 py-3 text-[12.5px] text-status-booked-fg"
        >
          <p>{PARTIAL_FILE_LOCK_MESSAGE}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setCompleteOpen(true)}>
            تکمیل پرونده
          </Button>
          <CompletePatientFileDialog
            open={completeOpen}
            onOpenChange={setCompleteOpen}
            patient={{
              id: current.patient.id,
              name: current.patient.name,
              phone: current.patient.phone,
              originLineId: current.patient.originLineId ?? null,
            }}
            onCompleted={() => load()}
          />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_352px]">
        {/* ستون کار */}
        <div className="flex flex-col gap-4">
          {current.service.id === null ? (
            // نوبتِ بی‌خدمت (۲۰۲۶-۱۰-۱۰): پذیرش فقط توضیح نوشته؛ خدمت همین‌جا ثبت می‌شود
            <SectionCard title="توضیح نوبت" meta="نوشتهٔ پذیرش">
              <p className="mt-[14px] rounded-[13px] bg-muted px-[14px] py-[12px] text-[13px] leading-6 whitespace-pre-wrap">
                {current.note || "بدون توضیح"}
              </p>
              <p className="mt-[10px] text-[10.5px] text-muted-foreground">
                خدمت‌هایی که انجام شد را از کارت پایین اضافه کنید؛ مبلغشان به صندوق می‌رود.
              </p>
            </SectionCard>
          ) : (
          <SectionCard title="خدمت این نوبت" meta="ثبت‌شده توسط پذیرش">
            <div className="mt-[14px] flex flex-wrap items-center justify-between gap-3 rounded-[13px] bg-muted px-[14px] py-[12px]">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium">{current.service.name}</div>
                {bookedService && (
                  <div className="mt-[3px] text-[10.5px] text-muted-foreground tabular-nums">
                    {packageFor(bookedService.id) ? "در دوره هست" : formatRial(bookedService.defaultPrice)}
                  </div>
                )}
              </div>
              {bookedDone ? (
                <span className="flex flex-none items-center gap-[7px] rounded-[10px] border border-status-done/40 px-[14px] py-[9px] text-[12px] font-medium text-status-done-fg">
                  <span className="size-[6px] rounded-full bg-status-done" aria-hidden />
                  انجام شد
                </span>
              ) : (
                <button
                  type="button"
                  // تا ویزیت شروع نشده، ثبت خدمت روی این نوبت بی‌معناست
                  disabled={busy || !bookedService || !inVisit}
                  onClick={() => bookedService && markDone(bookedService.id)}
                  className="h-[36px] flex-none rounded-[10px] border border-status-done/50 px-[14px] text-[12px] font-medium text-status-done-fg transition-colors hover:bg-status-done/10 disabled:opacity-50 max-md:h-[44px]"
                >
                  انجام شد
                </button>
              )}
            </div>
            {extras.map((x) => {
              const done = current.records.some((r) => r.serviceId === x.id)
              return (
                <div
                  key={x.id}
                  className="mt-[8px] flex flex-wrap items-center justify-between gap-3 rounded-[13px] bg-muted px-[14px] py-[12px]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{x.name}</div>
                    <div className="mt-[3px] text-[10.5px] text-muted-foreground">
                      {packageFor(x.id) ? "خدمت همراه · در دوره هست" : "خدمت همراه"}
                    </div>
                  </div>
                  {done ? (
                    <span className="flex flex-none items-center gap-[7px] rounded-[10px] border border-status-done/40 px-[14px] py-[9px] text-[12px] font-medium text-status-done-fg">
                      <span className="size-[6px] rounded-full bg-status-done" aria-hidden />
                      انجام شد
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || !inVisit}
                      onClick={() => markDone(x.id)}
                      className="h-[36px] flex-none rounded-[10px] border border-status-done/50 px-[14px] text-[12px] font-medium text-status-done-fg transition-colors hover:bg-status-done/10 disabled:opacity-50 max-md:h-[44px]"
                    >
                      انجام شد
                    </button>
                  )}
                </div>
              )
            })}
            <p className="mt-[10px] text-[10.5px] text-muted-foreground">
              «انجام شد» خدمت را به پروندهٔ همین نوبت می‌چسباند و مبلغش به صندوق می‌رود.
            </p>
          </SectionCard>
          )}

          <SectionCard
            title={current.service.id === null ? "خدمت‌های این ویزیت" : "کاری که همین حالا اضافه شد"}
            meta={current.service.id === null ? "هر کاری که داخل اتاق انجام شد" : "مشاوره‌ای که به درمان تبدیل شد"}
          >
            <button
              type="button"
              disabled={busy || !inVisit}
              onClick={() => setPicker({ open: true, confirmId: null })}
              className="mt-[14px] flex min-h-[44px] w-full flex-col items-start justify-center rounded-[12px] border border-dashed px-[14px] py-[8px] text-start text-[12.5px] transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:w-auto"
            >
              <span className="font-medium">+ افزودن خدمت</span>
              {sessionsLeft > 0 && (
                <span className="text-[10.5px] text-muted-foreground">
                  {toPersianDigits(String(sessionsLeft))} جلسه دوره مانده
                </span>
              )}
            </button>
            <ServicePicker
              open={picker.open}
              onOpenChange={(open) => setPicker((p) => ({ ...p, open }))}
              confirmServiceId={picker.confirmId}
              lines={lines}
              services={services}
              categories={categories}
              defaultLineId={current.provider?.lineId ?? null}
              packages={pkgRows}
              packagesError={packagesError}
              ownLineClient={ownLineClient}
              onPick={addService}
            />

            {current.records.length === 0 ? (
              <p className="mt-[14px] text-[12px] text-muted-foreground">
                هنوز خدمتی ثبت نشده است
              </p>
            ) : (
              <ul className="mt-[14px] flex flex-col gap-[7px]">
                {current.records.map((r) => (
                  <RecordLine
                    key={r.id}
                    record={r}
                    busy={busy}
                    canPrice={canPrice && !ownLineClient}
                    canDiscount={canDiscount && !ownLineClient}
                    catalogPrice={
                      services.find((s) => s.id === r.serviceId)?.defaultPrice ?? r.amount
                    }
                    onRemove={removeRecord}
                    onNote={appendNote}
                    onPrice={setPrice}
                  />
                ))}
              </ul>
            )}
          </SectionCard>

          {/* نوار پایانی طرح: جمع سمت راست، اقدام سمت چپ. مراجعی که هنوز داخل
              نرفته اول باید شروع شود — همان دکمه جایش را می‌گیرد */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] border bg-card px-[18px] py-[16px]">
            <div className="flex items-baseline gap-[10px]">
              <span className="text-[12.5px] text-muted-foreground">جمع این ویزیت</span>
              <span className="text-[18px] font-medium tabular-nums">
                {formatRial(current.totals.total)}
              </span>
            </div>
            {/* ویزیتِ تمام‌شده، لغوشده یا غیبت دیگر شروع نمی‌شود (فاز ۳) — سرور
                `400` می‌داد و دکمه فقط خطا می‌ساخت */}
            {(["done", "canceled", "no_show", "expired"] as string[]).includes(current.status) ? (
              <span className="text-[12px] text-muted-foreground">
                {current.status === "done"
                  ? "این ویزیت تمام شده است"
                  : current.status === "expired"
                    ? "این نوبت منقضی شده است"
                    : "این نوبت لغو شده است"}
              </span>
            ) : (
            <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
              <button
                type="button"
                // بدون خدمتِ ثبت‌شده ویزیت بسته نمی‌شود — مگر «مراجع خود لاین» (v2.06)
                disabled={busy || needsServiceToEnd}
                onClick={() => (inVisit ? endVisit() : startVisit())}
                className="h-[44px] w-full rounded-[12px] border border-primary px-[22px] text-[13px] font-medium text-accent-foreground transition-colors hover:bg-accent disabled:opacity-50 sm:w-auto"
              >
                {inVisit
                  ? ownLineClient
                    ? "پایان ویزیت"
                    : "پایان ویزیت و ارسال به صندوق"
                  : "شروع درمان"}
              </button>
              {needsServiceToEnd && (
                <span className="text-[10.5px] text-muted-foreground">
                  اول خدمت این ویزیت را ثبت کنید — مشاورهٔ بدون هزینه هم یک خدمت است
                </span>
              )}
              {ownLineClient && inVisit && current.records.length === 0 && (
                <span className="text-[10.5px] text-muted-foreground">
                  مراجع خود لاین: می‌توانید بدون خدمت تمام کنید
                </span>
              )}
            </div>
            )}
          </div>

          {/* گالری قبل/بعد در ستون کارِ پزشک — تصمیم مالک ۲۰۲۶-۰۸-۱۴: پزشک هم
              باید همین‌جا عکس بگذارد، نه اینکه برود پروندهٔ بیمار */}
          {/* دوره‌های مراجع (۲۰۲۶-۱۰-۱۷): فعال‌کردن، پرداخت و ماندهٔ جلسه بدون رفتن به پرونده */}
          {current.patient && <PatientPackagesPanel patientId={current.patient.id} onChanged={load} />}

          {current.patient && (
            <PhotoGallery
              patientId={current.patient.id}
              appointmentId={current.id}
              visitFocus
            />
          )}
        </div>

        {/* ستون زمینه */}
        <aside className="flex flex-col gap-4">
          <div className="rounded-[14px] border border-status-done/35 bg-status-done/7 p-[13px]">
            <div className="flex items-center gap-[8px] text-[11.5px] font-medium text-status-done-fg">
              <span className="size-[7px] rounded-full bg-status-done" aria-hidden />
              اتاق شما باز است
            </div>
            <p className="mt-[4px] text-[10.5px] text-muted-foreground">
              {current.provider?.name ?? "بدون ارائه‌دهنده"} ·{" "}
              {toPersianDigits(String(queue.filter((r) => r.status !== "done").length))} نوبت مانده
            </p>
          </div>

          <div>
            <p className="px-[4px] text-[10.5px] text-muted-foreground">صف امروز</p>
            <ul className="mt-[8px] flex flex-col gap-[6px]">
              {queue.map((row) => (
                <QueueLine key={row.id} row={row} active={row.id === current.id} />
              ))}
            </ul>
          </div>

          <SectionCard
            title="سوابق بیمار"
            meta={
              current.patient ? (
                <Link
                  href={`/patients/${current.patient.id}`}
                  className="text-accent-foreground max-md:inline-flex max-md:min-h-[44px] max-md:items-center"
                >
                  همه
                </Link>
              ) : undefined
            }
          >
            {historyError ? (
              <div role="alert" className="mt-[12px] space-y-2">
                <p className="text-[12px] text-muted-foreground">سابقه بارگذاری نشد: {historyError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!patientId) return
                    setHistory({ id: patientId, rows: [], error: null })
                    apiFetch<{ rows: HistoryRow[] }>(`/api/v1/patients/${patientId}/history`)
                      .then((r) => setHistory({ id: patientId, rows: r.rows, error: null }))
                      .catch((e: Error) => setHistory({ id: patientId, rows: [], error: e.message }))
                  }}
                >
                  تلاش دوباره
                </Button>
              </div>
            ) : historyRows.length === 0 ? (
              <p className="mt-[12px] text-[12px] text-muted-foreground">سابقه‌ای ثبت نشده است</p>
            ) : (
              <ul className="mt-[12px] flex flex-col gap-[7px]">
                {historyRows.slice(0, 4).map((row) => (
                  <HistoryLine key={row.id} row={row} />
                ))}
              </ul>
            )}
          </SectionCard>

          <SectionCard title="بیمار بعدی">
            {next ? (
              <div className="mt-[12px] flex items-center gap-[11px]">
                <span className="flex size-[36px] flex-none items-center justify-center rounded-full bg-secondary text-[13px] font-medium text-secondary-foreground">
                  {(next.patient?.name ?? "ر").slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium">
                    {next.patient?.name ?? "رزرو"}
                  </div>
                  <div className="truncate text-[10.5px] text-muted-foreground">
                    <span dir="ltr" className="tabular-nums">
                      {toPersianDigits(formatTehranTime(next.startsAt))}
                    </span>
                    {" · "}
                    {next.service.name}
                  </div>
                </div>
                <span className="flex-none rounded-full bg-status-booked-bg px-[9px] py-[3px] text-[10.5px] font-medium text-status-booked-fg">
                  در انتظار
                </span>
              </div>
            ) : (
              <p className="mt-[12px] text-[12px] text-muted-foreground">کسی در صف نیست</p>
            )}
          </SectionCard>
        </aside>
      </div>
    </div>
  )
}
