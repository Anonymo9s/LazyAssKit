"use client"

import * as React from "react"
import { Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { isExpired, isNearExpiry, lotLabel } from "@/lib/stock-lot-display"
import { useCan, useSession } from "@/components/session-context"
import { toPersianDigits, toLatinDigits } from "@/lib/digits"
import { tehranInstant, tehranTimeOfDay, toUtcIso } from "@/lib/date"
import { formatRial } from "@/components/money"
import { PAYMENT_ENTRY_METHODS, PAYMENT_METHOD_LABEL } from "@/lib/visit-types"
import {
  CLINIC_LASER_LINE_CODE,
  pickClinicLaserProvider,
} from "@/lib/clinic-laser"
import { pickServiceContract, type SettlementContract, type SettlementRecord } from "@/lib/settlement"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { TimePicker } from "@/components/time-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/design-bits"
import { ServicePickerField } from "@/components/service-picker-field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { CustomFieldDef } from "@/lib/custom-fields"
import type { CategoryNode } from "@/lib/service-categories"
import { usePatientSearch } from "@/lib/use-patient-search"
import { OverPriceDialog } from "@/components/over-price-dialog"
import { ApiError } from "@/components/fetcher"
import { OVER_PRICE_CODE, checkOverPrice } from "@/lib/over-price"

type Line = { id: string; code: string; name: string }
type Provider = { id: string; name: string; lineId: string | null; type: string }
type Service = {
  id: string
  lineId: string
  name: string
  defaultPrice: number
  category: string | null
  categoryId: string | null
  usageCount?: number
}
type ConsumableItem = {
  id: string
  name: string
  unit: string
  unitCost: number
  category: string | null
}
type PatientHit = { id: string; code: string; name: string }
type SoldItem = { serviceId: string; serviceName: string; sessions: number; used: number; remaining: number }
type PatientPackage = {
  id: string
  packageName: string
  /** از `v1.16` یک دوره چند خدمت دارد، هرکدام با ماندهٔ خودش */
  items: SoldItem[]
  sessionsTotal: number
  sessionsUsed: number
  remaining: number
  price: number
  /** جمع دریافتیِ دوره تا امروز — بدهیِ دوره = قیمت منهای این */
  paidAmount: number
}

const CLEAR = " clear"
/** Free-text legacy SR methods — نقد removed (clinic no longer accepts cash). */
const PAYMENT_METHODS = ["کارت", "کارت‌خوان", "آنلاین", "نسیه"]

function AmountInput({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      dir="ltr"
      value={value}
      onChange={(e) => onChange(toLatinDigits(e.target.value))}
    />
  )
}

export default function NewServiceRecordPage() {
  return (
    <Suspense>
      <NewServiceRecordForm />
    </Suspense>
  )
}

function NewServiceRecordForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const preselectedPatient = searchParams.get("patient")

  const [lines, setLines] = React.useState<Line[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [services, setServices] = React.useState<Service[]>([])
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])

  const [patientId, setPatientId] = React.useState("")
  const [patientLabel, setPatientLabel] = React.useState("")
  const [patientQuery, setPatientQuery] = React.useState("")
  const {
    rows: patientHits,
    searching: patientSearching,
    hasMore: patientHasMore,
    loadMore: loadMorePatients,
  } = usePatientSearch<PatientHit>(patientQuery)

  const [serviceId, setServiceId] = React.useState("")
  const [providerId, setProviderId] = React.useState("")
  const [lineId, setLineId] = React.useState("")
  const [performedAt, setPerformedAt] = React.useState<Date | null>(new Date())
  // تقویم فقط تاریخ می‌دهد (نیمه‌شب) — ساعت جدا گرفته می‌شود وگرنه ساعت خدمت گم می‌شود
  const [performedTime, setPerformedTime] = React.useState(() => tehranTimeOfDay(new Date()))
  const [amount, setAmount] = React.useState("")
  const [discountShared, setDiscountShared] = React.useState("")
  const [discountClinic, setDiscountClinic] = React.useState("")
  /**
   * تخفیف کلینیک می‌تواند مبلغ یا درصد باشد (سقف از قرارداد).
   * تخفیف مشترک همیشه مبلغ (یا % کمکی که به مبلغ تبدیل می‌شود در آینده).
   */
  const [discountMode, setDiscountMode] = React.useState<"amount" | "percent">("amount")
  const [discountPct, setDiscountPct] = React.useState("")
  /** همراه صاحبش نگه داشته می‌شود تا بعد از تعویض ارائه‌دهنده، قراردادِ نفر قبلی نماند */
  const [loadedContracts, setLoadedContracts] = React.useState<{
    providerId: string
    rows: SettlementContract[]
  }>({ providerId: "", rows: [] })
  const canDiscountPct = useCan("management")
  const [paidAmount, setPaidAmount] = React.useState("")
  const [paymentMethod, setPaymentMethod] = React.useState(CLEAR)
  /** قسطِ دوره در همین جلسه (۲۰۲۶-۰۹-۳۰) — اختیاری؛ منشی هر مبلغی را که مشتری می‌دهد می‌زند */
  const [packagePaid, setPackagePaid] = React.useState("")
  const [packageMethod, setPackageMethod] = React.useState<keyof typeof PAYMENT_METHOD_LABEL>("pos")
  const [locationContext, setLocationContext] = React.useState(CLEAR)
  // فهرست همراه صاحبش نگه داشته می‌شود — بعد از تعویض بیمار، دورهٔ بیمار قبلی
  // نباید حتی یک لحظه در فهرست بماند
  const [loadedPackages, setLoadedPackages] = React.useState<{
    patientId: string
    rows: PatientPackage[]
  }>({ patientId: "", rows: [] })
  const [packageId, setPackageId] = React.useState(CLEAR)
  const [overPriceOpen, setOverPriceOpen] = React.useState(false)
  const [overPriceExplanation, setOverPriceExplanation] = React.useState("")
  const [consumableItems, setConsumableItems] = React.useState<ConsumableItem[]>([])
  const [usages, setUsages] = React.useState<{ itemId: string; qty: string; stockLotId?: string }[]>([])
  const [lotsByItem, setLotsByItem] = React.useState<
    Record<string, { id: string; lotCode: string | null; expiresAt: string | null; qtyRemaining: number }[]>
  >({})
  const [custom, setCustom] = React.useState<Record<string, unknown>>({})
  const [pending, setPending] = React.useState(false)
  const [categories, setCategories] = React.useState<CategoryNode[]>([])

  React.useEffect(() => {
    apiFetch<Line[]>("/api/v1/lines").then(setLines).catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Service[]>("/api/v1/services?stats=1")
      .then(setServices)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<CategoryNode[]>("/api/v1/service-categories")
      .then(setCategories)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<ConsumableItem[]>("/api/v1/consumables")
      .then(setConsumableItems)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=service_record")
      .then(setDefs)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  /**
   * سقف تخفیف درصدی = سهم کلینیک در قرارداد فعالِ همین ارائه‌دهنده.
   * `GET /contracts` مدیریت‌محور است، پس برای بقیهٔ نقش‌ها بی‌صدا رد می‌شود و
   * حالت درصدی هم اصلاً نشان داده نمی‌شود.
   */
  React.useEffect(() => {
    // بدون ارائه‌دهنده سقفی هم نیست؛ `null`دهی همان‌جا در `pctCap` انجام می‌شود
    // نه با `setState` همگام داخل `effect` (کاسکید رندر — یافتهٔ lint)
    if (!canDiscountPct || !providerId) return
    let alive = true
    apiFetch<
      Array<Omit<SettlementContract, "effectiveFrom" | "effectiveTo"> & { effectiveFrom: string; effectiveTo: string | null }>
    >(`/api/v1/contracts?provider=${providerId}`)
      .then((rows) => {
        if (!alive) return
        setLoadedContracts({
          providerId,
          rows: rows.map((c) => ({
            ...c,
            effectiveFrom: new Date(c.effectiveFrom),
            effectiveTo: c.effectiveTo ? new Date(c.effectiveTo) : null,
          })),
        })
      })
      .catch(() => setLoadedContracts({ providerId, rows: [] }))
    return () => {
      alive = false
    }
  }, [canDiscountPct, providerId])

  React.useEffect(() => {
    if (!preselectedPatient) return
    apiFetch<{ id: string; code: string; name: string }>(`/api/v1/patients/${preselectedPatient}`)
      .then((p) => {
        setPatientId(p.id)
        setPatientLabel(`${p.name} (${p.code})`)
      })
      .catch(() => {})
  }, [preselectedPatient])

  // دوره‌های باز همین بیمار — فقط برای خدمتی که دوره‌اش را خریده معنا دارند
  React.useEffect(() => {
    if (!patientId) return
    let live = true
    apiFetch<PatientPackage[]>(`/api/v1/patient-packages?patient=${patientId}&open=1`)
      .then((rows) => {
        if (live) setLoadedPackages({ patientId, rows })
      })
      .catch((e: Error) => toast.error(e.message))
    return () => {
      live = false
    }
  }, [patientId])

  // دوره‌ای که **همین خدمت** را با جلسهٔ مانده دارد؛ دورهٔ چندخدمتی برای هر
  // خدمتش جداگانه واجد شرایط می‌شود (v1.16)
  const eligiblePackages =
    patientId && loadedPackages.patientId === patientId
      ? loadedPackages.rows.filter((p) =>
          p.items.some((i) => i.serviceId === serviceId && i.remaining > 0),
        )
      : []
  const activePackage = eligiblePackages.find((p) => p.id === packageId) ?? null

  /**
   * تخفیف نهایی به ریال — یک منبع حقیقت برای نمایش و ثبت. در حالت درصدی از
   * مبلغ خدمت حساب می‌شود و سقفش سهم کلینیک است؛ اگر قراردادِ درصدی نباشد
   * سقفی هم نیست، چون آنجا اصلاً سهم کلینیکی وجود ندارد که تخفیف از آن برود.
   */
  /**
   * سقف از **همان** قراردادی می‌آید که موتور تسویه برای این رکورد برمی‌دارد
   * (`pickServiceContract` با دسته، محل و تاریخِ خودِ خدمت). تا فاز ۲ کمینهٔ
   * همهٔ قراردادهای فعالِ «امروز» بود و دسته و محل را نمی‌دید.
   * «تقسیم سود» سقف ندارد: آن‌جا تخفیف بین دو طرف شریک است.
   */
  const matchedContract =
    loadedContracts.providerId === providerId && providerId
      ? pickServiceContract(loadedContracts.rows, {
          providerId,
          serviceCategory: services.find((x) => x.id === serviceId)?.category ?? null,
          locationContext: locationContext === CLEAR ? null : locationContext,
          performedAt: performedAt ? tehranInstant(performedAt, performedTime) : new Date(),
        } as SettlementRecord)
      : null
  const clinicPct =
    matchedContract &&
    matchedContract.ruleType !== "profit_split_after_cost" &&
    matchedContract.ruleType !== "profit_pct"
      ? matchedContract.rate
      : null
  const pctCap = clinicPct ?? 100
  const pctValue = Math.min(Math.max(Number(toLatinDigits(discountPct)) || 0, 0), pctCap)
  const effectiveClinicDiscount =
    discountMode === "percent"
      ? Math.round(((Number(toLatinDigits(amount)) || 0) * pctValue) / 100)
      : Number(toLatinDigits(discountClinic)) || 0
  const effectiveSharedDiscount = Number(toLatinDigits(discountShared)) || 0
  const effectiveDiscount = effectiveSharedDiscount + effectiveClinicDiscount
  const activeItem = activePackage?.items.find((i) => i.serviceId === serviceId) ?? null

  // تا وقتی لاین انتخاب نشده هیچ‌کدام باز نمی‌شوند، و ارائه‌دهندهٔ بی‌لاین دیگر
  // در همهٔ لاین‌ها ظاهر نمی‌شود (خواستهٔ مالک: ارائه‌دهندهٔ اضافه نشان نده)
  // شرح از فهرست عمومی فیلدهای سفارشی جدا می‌شود تا زیر «خدمت» بنشیند
  const descriptionDef = defs.find((d) => d.key === "description" && d.active)
  const otherDefs = defs.filter((d) => d.id !== descriptionDef?.id)
  const session = useSession()
  /** LAZ-67: secretary + manager may grant both discount types */
  const canDiscount = session.role === "management" || session.role === "secretary"

  // نقش «لاین» فقط در لاین خودش خدمت ثبت می‌کند (`canWriteLine`). قبلاً هر ۹
  // لاین در فهرست بود و انتخاب هرکدام جز خودش روی «ثبت خدمت» `403` می‌داد.
  // شکلِ `fail-closed`، همان `reception`: لاینِ بدون `lineId` فهرستِ خالی
  // می‌گیرد نه هر ۹ لاین — وگرنه دقیقاً همان بن‌بستِ `403` برمی‌گردد
  const pickableLines = lines.filter(
    (l) => session.role !== "line" || l.id === session.lineId,
  )
  const visibleServices = lineId ? services.filter((s) => s.lineId === lineId) : []
  const selectedLine = lines.find((l) => l.id === lineId)
  const isClinicLaserLine = selectedLine?.code === CLINIC_LASER_LINE_CODE
  const clinicLaserUnit = lineId
    ? pickClinicLaserProvider(
        providers.map((p) => ({ id: p.id, name: p.name, lineId: p.lineId })),
        lineId,
      )
    : null
  // لیزر کلینیک: فقط واحد لیزر؛ وگرنه همهٔ ارائه‌دهندگان همان لاین
  const visibleProviders = lineId
    ? isClinicLaserLine && clinicLaserUnit
      ? providers.filter((p) => p.id === clinicLaserUnit.id)
      : providers.filter((p) => p.lineId === lineId)
    : []

  function applyClinicLaserProvider(nextLineId: string) {
    const line = lines.find((l) => l.id === nextLineId)
    if (line?.code !== CLINIC_LASER_LINE_CODE) return false
    const unit = pickClinicLaserProvider(
      providers.map((p) => ({ id: p.id, name: p.name, lineId: p.lineId })),
      nextLineId,
    )
    if (unit) {
      setProviderId(unit.id)
      return true
    }
    setProviderId("")
    return true
  }

  function pickService(id: string) {
    const prev = services.find((s) => s.id === serviceId)
    setServiceId(id)
    // دورهٔ خدمت قبلی به خدمت تازه نمی‌خورد — سرور هم ردش می‌کند، ولی نباید انتخاب‌شده بماند
    setPackageId(CLEAR)
    const service = services.find((s) => s.id === id)
    if (service) {
      setLineId(service.lineId)
      applyClinicLaserProvider(service.lineId)
      // مبلغ دست‌نخورده (خالی یا برابر قیمت خدمت قبلی) با قیمت خدمت جدید جایگزین می‌شود؛
      // مبلغی که کاربر خودش عوض کرده دست نمی‌خورد
      if (!amount || (prev && amount === String(prev.defaultPrice))) {
        setAmount(String(service.defaultPrice))
      }
    }
  }

  function pickLine(id: string) {
    setLineId(id)
    // انتخاب‌های خارج از لاین جدید پاک می‌شوند — وگرنه id قدیمی مخفیانه submit می‌شد
    const service = services.find((s) => s.id === serviceId)
    if (service && service.lineId !== id) {
      setServiceId("")
      setPackageId(CLEAR)
    }
    if (applyClinicLaserProvider(id)) return
    const provider = providers.find((p) => p.id === providerId)
    if (provider && provider.lineId !== id) setProviderId("")
  }

  async function saveRecord(explanation?: string) {
    if (!patientId) return toast.error("بیمار را انتخاب کنید")
    if (!serviceId) return toast.error("خدمت را انتخاب کنید")
    if (!providerId) return toast.error("ارائه‌دهنده را انتخاب کنید")
    if (!lineId) return toast.error("لاین را انتخاب کنید")
    if (!performedAt) return toast.error("تاریخ را انتخاب کنید")
    const performedInstant = tehranInstant(performedAt, performedTime)
    if (!performedInstant) return toast.error("ساعت نامعتبر است")
    // Number("") صفر می‌شود — خدمت رایگان خاموش ثبت می‌شد
    if (!activePackage && !amount.trim()) return toast.error("مبلغ را وارد کنید")
    const packageDebt = activePackage ? activePackage.price - activePackage.paidAmount : 0
    const packageInstallment = activePackage ? Number(toLatinDigits(packagePaid)) || 0 : 0
    if (packageInstallment < 0) return toast.error("دریافتی دوره نامعتبر است")
    if (packageInstallment > packageDebt) return toast.error("دریافتی از بدهی دوره بیشتر است")

    const chosenUsages = usages
      .filter((u) => u.itemId && Number(u.qty) > 0)
      .map((u) => ({
        itemId: u.itemId,
        qty: Number(u.qty),
        ...(u.stockLotId ? { stockLotId: u.stockLotId } : {}),
      }))

    setPending(true)
    try {
      await apiFetch("/api/v1/service-records", {
        method: "POST",
        body: {
          patientId,
          serviceId,
          providerId,
          lineId,
          performedAt: toUtcIso(performedInstant),
          // جلسهٔ دوره: نه مبلغ، نه تخفیف، نه دریافتی — پولش هنگام خرید گرفته شده
          patientPackageId: activePackage?.id,
          amount: activePackage ? undefined : Number(amount),
          discountShared:
            activePackage || !effectiveSharedDiscount ? undefined : effectiveSharedDiscount,
          discountClinic:
            activePackage || !effectiveClinicDiscount ? undefined : effectiveClinicDiscount,
          paidAmount: activePackage || !paidAmount ? undefined : Number(paidAmount),
          paymentMethod: activePackage || paymentMethod === CLEAR ? undefined : paymentMethod,
          locationContext: locationContext === CLEAR ? undefined : locationContext,
          // نیامدنِ کلید یعنی «نسخهٔ خودِ خدمت مصرف شود» (طرح `5b`). فرم قبلاً
          // همیشه `[]` می‌فرستاد و چون آرایهٔ خالیِ صریح یعنی «این بار هیچ»،
          // نسخه از مسیرِ اصلی **هرگز** اعمال نمی‌شد و انبار کم نمی‌شد (v1.30)
          consumables: chosenUsages.length ? chosenUsages : undefined,
          custom,
          ...(explanation ? { overPriceExplanation: explanation } : {}),
        },
      })
      setOverPriceOpen(false)
      // قسطِ دوره جدا از رکورد ثبت می‌شود (دفتر دریافتیِ دوره، v1.30)؛ اگر این
      // یکی بیفتد، جلسه ثبت شده و منشی فقط قسط را از پرونده دوباره می‌زند
      if (activePackage && packageInstallment > 0) {
        try {
          await apiFetch(`/api/v1/patient-packages/${activePackage.id}/payments`, {
            method: "POST",
            body: { amount: packageInstallment, method: packageMethod, note: "دریافتی هنگام جلسه" },
          })
        } catch (e) {
          toast.error(`جلسه ثبت شد ولی دریافتی دوره ثبت نشد: ${(e as Error).message}`)
          router.push(`/patients/${patientId}`)
          return
        }
      }
      toast.success("خدمت ثبت شد")
      router.push(`/patients/${patientId}`)
    } catch (e) {
      const err = e as ApiError
      if (err instanceof ApiError && err.code === OVER_PRICE_CODE) {
        setOverPriceOpen(true)
      } else {
        toast.error(err.message)
      }
    } finally {
      setPending(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (activePackage) {
      await saveRecord()
      return
    }
    const service = services.find((s) => s.id === serviceId)
    const entered = Number(toLatinDigits(amount)) || 0
    const catalog = service?.defaultPrice ?? 0
    const check = checkOverPrice(entered, catalog, overPriceExplanation)
    if (check.over && !check.explanationOk) {
      setOverPriceOpen(true)
      return
    }
    await saveRecord(check.over ? overPriceExplanation : undefined)
  }

  return (
    <div className="flex flex-col">
      <PageHeader title="ثبت خدمت" />
      <div className="flex flex-col gap-4 px-[26px] py-5">
      <div className="rounded-2xl border bg-card p-4 sm:p-5">
        <div>
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="sr-patient">بیمار</Label>
              {patientId ? (
                <div className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-sm">
                  <span>{patientLabel}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPatientId("")
                      setPatientLabel("")
                    }}
                  >
                    تغییر
                  </Button>
                </div>
              ) : (
                <div className="relative">
                  <Input
                    id="sr-patient"
                    placeholder="جست‌وجوی نام یا کد بیمار"
                    value={patientQuery}
                    onChange={(e) => setPatientQuery(e.target.value)}
                  />
                  {patientHits.length > 0 && (
                    <div className="absolute z-10 mt-1 w-full rounded-lg border bg-popover shadow-md">
                      {patientHits.map((p) => (
                        <button
                          type="button"
                          key={p.id}
                          className="block w-full px-2.5 py-1.5 text-start text-sm hover:bg-muted"
                          onClick={() => {
                            setPatientId(p.id)
                            setPatientLabel(`${p.name} (${p.code})`)
                            setPatientQuery("")
                          }}
                        >
                          {p.name} ({p.code})
                        </button>
                      ))}
                      {patientHasMore && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full"
                          onClick={loadMorePatients}
                          disabled={patientSearching}
                        >
                          نمایش بیشتر
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ترتیب قطعی مالک: لاین ← ارائه‌دهنده ← خدمت. هر کدام دامنهٔ بعدی را
                تنگ می‌کند، پس گزینهٔ بی‌ربط اصلاً دیده نمی‌شود. */}
            <div className="space-y-1.5">
              <Label htmlFor="sr-line">لاین</Label>
              <Select value={lineId} onValueChange={pickLine}>
                <SelectTrigger id="sr-line" className="w-full">
                  <SelectValue placeholder="انتخاب کنید" />
                </SelectTrigger>
                <SelectContent>
                  {pickableLines.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sr-provider">ارائه‌دهنده</Label>
              <Select
                value={providerId}
                onValueChange={setProviderId}
                disabled={!lineId || isClinicLaserLine}
              >
                <SelectTrigger id="sr-provider" className="w-full">
                  <SelectValue
                    placeholder={
                      !lineId
                        ? "اول لاین را انتخاب کنید"
                        : isClinicLaserLine && !clinicLaserUnit
                          ? "واحد لیزر تعریف نشده"
                          : "انتخاب کنید"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {visibleProviders.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isClinicLaserLine && clinicLaserUnit && (
                <p className="text-xs text-muted-foreground">
                  خدمت لیزر همیشه با واحد لیزر کلینیک ثبت می‌شود.
                </p>
              )}
              {lineId && visibleProviders.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  برای این لاین هنوز ارائه‌دهنده‌ای تعریف نشده — از صفحهٔ «خدمات» اضافه کنید.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sr-service">خدمت</Label>
              <ServicePickerField
                id="sr-service"
                services={visibleServices}
                categories={categories}
                value={serviceId}
                onValueChange={pickService}
                disabled={!lineId}
                lineId={lineId || null}
                showPrice
                placeholder={lineId ? "انتخاب کنید" : "اول لاین را انتخاب کنید"}
              />
            </div>

            {/* شرح دستی، دقیقاً زیر خدمت: نام کاتالوگی همیشه کلی است («فیشال»)
                ولی چیزی که واقعاً انجام شده جزئیات دارد («۲ سی‌سی مزو پلوریال»).
                همان `custom.description` است، فقط از فهرست عمومی جدا شده تا سرِ
                جای خودش بنشیند. */}
            {descriptionDef && (
              <div className="space-y-1.5">
                <Label htmlFor="sr-description">{descriptionDef.label}</Label>
                <Input
                  id="sr-description"
                  placeholder="دقیقاً چه کاری انجام شد؟ مثلاً «۲ سی‌سی مزو پلوریال»"
                  value={typeof custom.description === "string" ? custom.description : ""}
                  onChange={(e) => setCustom((c) => ({ ...c, description: e.target.value }))}
                />
              </div>
            )}

            {/* «تاریخ انجام / ساعت» جفت طبیعی‌اند و در موبایل هم کنار هم
                می‌مانند؛ فقط ساعت از `input[type=time]` لاتین به انتخابگر
                فارسی رفت */}
            <div className="flex gap-2 max-md:flex-col">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="sr-date">تاریخ انجام</Label>
                <JalaliDatePicker id="sr-date" value={performedAt} onChange={setPerformedAt} />
              </div>
              <div className="w-44 space-y-1.5 max-md:w-full">
                <Label htmlFor="sr-time">ساعت</Label>
                <TimePicker id="sr-time" value={performedTime} onChange={setPerformedTime} />
              </div>
            </div>

            {eligiblePackages.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="sr-package">دورهٔ پیش‌خریدشده</Label>
                <Select value={packageId} onValueChange={setPackageId}>
                  <SelectTrigger id="sr-package" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={CLEAR}>— بدون دوره (خدمت عادی) —</SelectItem>
                    {eligiblePackages.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.packageName} —{" "}
                        {toPersianDigits(
                          String(p.items.find((i) => i.serviceId === serviceId)?.remaining ?? 0),
                        )}{" "}
                        جلسه از این خدمت مانده
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {activePackage ? (
              <div className="rounded-xl border bg-muted/40 p-3 text-sm">
                <p>
                  {activeItem && (
                    <>
                      {activeItem.serviceName}: جلسهٔ{" "}
                      {toPersianDigits(String(activeItem.used + 1))} از{" "}
                      {toPersianDigits(String(activeItem.sessions))} ·{" "}
                    </>
                  )}
                  کل دوره {toPersianDigits(String(activePackage.sessionsUsed + 1))} از{" "}
                  {toPersianDigits(String(activePackage.sessionsTotal))}
                </p>
                <p className="mt-1 text-muted-foreground">
                  جلسهٔ دوره مبلغ جدا ندارد؛ درآمد همان پول دریافتی دوره است.
                </p>
                {activePackage.price - activePackage.paidAmount > 0 ? (
                  <>
                    <p className="mt-1 text-muted-foreground">
                      ماندهٔ بدهی دوره: {formatRial(activePackage.price - activePackage.paidAmount)}
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="sr-package-paid">دریافتی امروز بابت دوره (ریال)</Label>
                        <AmountInput id="sr-package-paid" value={packagePaid} onChange={setPackagePaid} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="sr-package-method">روش پرداخت</Label>
                        <Select
                          value={packageMethod}
                          onValueChange={(v) => setPackageMethod(v as keyof typeof PAYMENT_METHOD_LABEL)}
                        >
                          <SelectTrigger id="sr-package-method" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PAYMENT_ENTRY_METHODS.map((m) => (
                              <SelectItem key={m} value={m}>
                                {PAYMENT_METHOD_LABEL[m]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      اختیاری؛ هر مبلغی که مشتری امروز می‌دهد. خالی یعنی این جلسه پرداختی ندارد.
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-muted-foreground">دوره تسویه شده — این جلسه پرداختی ندارد.</p>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="sr-amount">مبلغ (ریال)</Label>
                  <AmountInput id="sr-amount" value={amount} onChange={setAmount} />
                </div>
                {/* LAZ-67: تخفیف مشترک + تخفیف کلینیک — منشی و مدیر */}
                {canDiscount && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="sr-discount-shared">تخفیف مشترک (ریال)</Label>
                      <AmountInput
                        id="sr-discount-shared"
                        value={discountShared}
                        onChange={setDiscountShared}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        اول از پایهٔ درصد کم می‌شود (هر دو طرف شریک‌اند).
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label
                          htmlFor={discountMode === "percent" ? "sr-discount-pct" : "sr-discount-clinic"}
                        >
                          {discountMode === "percent" ? "تخفیف کلینیک (درصد)" : "تخفیف کلینیک (ریال)"}
                        </Label>
                        {canDiscountPct && (
                          <div className="flex gap-1">
                            {(["amount", "percent"] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setDiscountMode(m)}
                                aria-pressed={discountMode === m}
                                className={`h-[30px] max-md:h-[44px] rounded-[9px] border px-2.5 text-[11.5px] transition-colors ${
                                  discountMode === m
                                    ? "border-primary bg-primary/7 font-medium text-accent-foreground"
                                    : "text-secondary-foreground hover:bg-surface-hover"
                                }`}
                              >
                                {m === "amount" ? "مبلغ" : "درصد"}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      {discountMode === "percent" ? (
                        <>
                          <Input
                            id="sr-discount-pct"
                            type="number"
                            dir="ltr"
                            className="text-right"
                            min={0}
                            max={pctCap}
                            step={0.01}
                            value={discountPct}
                            onChange={(e) => setDiscountPct(e.target.value)}
                          />
                          <p className="text-[11px] text-muted-foreground">
                            {clinicPct === null
                              ? "سقف درصد از قرارداد فروش می‌آید؛ بدون قرارداد فروش سقفی نیست."
                              : `حداکثر ٪${toPersianDigits(String(clinicPct))} — سهم کلینیک.`}
                            {effectiveClinicDiscount > 0 &&
                              ` معادل ${formatRial(effectiveClinicDiscount)}.`}
                          </p>
                        </>
                      ) : (
                        <AmountInput
                          id="sr-discount-clinic"
                          value={discountClinic}
                          onChange={setDiscountClinic}
                        />
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        فقط از سهم کلینیک کم می‌شود؛ پایهٔ درصد ارائه‌دهنده را عوض نمی‌کند.
                        {effectiveDiscount > 0 &&
                          ` خالص پس از هر دو تخفیف: ${formatRial(Math.max(0, (Number(toLatinDigits(amount)) || 0) - effectiveDiscount))}.`}
                      </p>
                    </div>
                  </>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="sr-paid">مبلغ پرداختی (ریال)</Label>
                  <AmountInput id="sr-paid" value={paidAmount} onChange={setPaidAmount} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="sr-payment">روش پرداخت</Label>
                  <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                    <SelectTrigger id="sr-payment" className="w-full">
                      <SelectValue placeholder="انتخاب کنید" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CLEAR}>— بدون انتخاب —</SelectItem>
                      {PAYMENT_METHODS.map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="sr-location">محل انجام</Label>
              <Select value={locationContext} onValueChange={setLocationContext}>
                <SelectTrigger id="sr-location" className="w-full">
                  <SelectValue placeholder="انتخاب کنید" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={CLEAR}>— بدون انتخاب —</SelectItem>
                  <SelectItem value="in_office">مطب</SelectItem>
                  <SelectItem value="hospital">بیمارستان</SelectItem>
                  <SelectItem value="visit">ویزیت</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>مواد</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setUsages((u) => [...u, { itemId: "", qty: "1" }])}
                >
                  افزودن قلم
                </Button>
              </div>
              {usages.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  چیزی اضافه نکنید یعنی نسخهٔ خودِ خدمت به‌طور خودکار مصرف و از انبار کم می‌شود.
                </p>
              )}
              {usages.map((u, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-lg border border-dashed p-2">
                  <div className="flex gap-2">
                  <Select
                    value={u.itemId}
                    onValueChange={(v) => {
                      setUsages((all) => all.map((x, j) => (j === i ? { ...x, itemId: v, stockLotId: undefined } : x)))
                      apiFetch<
                        { id: string; lotCode: string | null; expiresAt: string | null; qtyRemaining: number }[]
                      >(`/api/v1/consumables/${v}/lots`)
                        .then((lots) => setLotsByItem((m) => ({ ...m, [v]: lots })))
                        .catch(() => setLotsByItem((m) => ({ ...m, [v]: [] })))
                    }}
                  >
                    <SelectTrigger className="flex-1" aria-label="قلم مواد">
                      <SelectValue placeholder="قلم" />
                    </SelectTrigger>
                    <SelectContent>
                      {/* قلم بدون دسته در انبار زیر مواد می‌نشیند؛ مصرفی و وسایل اینجا نیستند */}
                      {consumableItems
                        .filter((it) => (it.category ?? "مواد") === "مواد")
                        .map((it) => (
                          <SelectItem key={it.id} value={it.id}>
                            {it.name} ({it.unit})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    dir="ltr"
                    className="w-20"
                    min={0}
                    step="any"
                    aria-label="مقدار"
                    value={u.qty}
                    onChange={(e) =>
                      setUsages((all) => all.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUsages((all) => all.filter((_, j) => j !== i))}
                  >
                    حذف
                  </Button>
                  </div>
                  {(lotsByItem[u.itemId]?.length ?? 0) > 0 && (
                    <div className="space-y-1">
                      <Label className="text-[11px]">لات مصرف (اختیاری — پیش‌فرض نزدیک‌ترین انقضا)</Label>
                      <Select
                        value={u.stockLotId ?? "_auto"}
                        onValueChange={(v) => {
                          if (v !== "_auto") {
                            const picked = lotsByItem[u.itemId]?.find((lot) => lot.id === v)
                            if (picked?.expiresAt && isExpired(new Date(picked.expiresAt))) return
                          }
                          setUsages((all) =>
                            all.map((x, j) =>
                              j === i ? { ...x, stockLotId: v === "_auto" ? undefined : v } : x,
                            ),
                          )
                        }}
                      >
                        <SelectTrigger className="h-8 text-[11px]">
                          <SelectValue placeholder="خودکار (FEFO)" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_auto">خودکار (FEFO)</SelectItem>
                          {lotsByItem[u.itemId]?.map((lot) => {
                            const expires = lot.expiresAt ? new Date(lot.expiresAt) : null
                            const expired = isExpired(expires)
                            return (
                              <SelectItem key={lot.id} value={lot.id} disabled={expired}>
                                {lotLabel({
                                  lotCode: lot.lotCode,
                                  expiresAt: expires,
                                  qtyRemaining: lot.qtyRemaining,
                                })}
                                {expired ? " · منقضی" : expires && isNearExpiry(expires) ? " ⚠ نزدیک انقضا" : ""}
                              </SelectItem>
                            )
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <CustomFieldsForm defs={otherDefs} values={custom} onChange={setCustom} />

            <Button type="submit" disabled={pending} className="w-full">
              {pending ? "در حال ثبت…" : "ثبت خدمت"}
            </Button>
          </form>
        </div>
      </div>
      </div>
      <OverPriceDialog
        open={overPriceOpen}
        catalogAmount={services.find((s) => s.id === serviceId)?.defaultPrice ?? 0}
        enteredAmount={Number(toLatinDigits(amount)) || 0}
        pending={pending}
        initialExplanation={overPriceExplanation}
        onCancel={() => setOverPriceOpen(false)}
        onConfirm={(text) => {
          setOverPriceExplanation(text)
          void saveRecord(text)
        }}
      />
    </div>
  )
}
