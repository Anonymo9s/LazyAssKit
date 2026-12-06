"use client"

// پانل «افزودن نوبت» — ستون ۴۲۰ پیکسلیِ سمت چپ کارت `3b`.
// در طرح این پانل **همیشه روی صفحه است**، نه پشت یک مودال؛ پس جزئی از خودِ
// صفحهٔ نوبت‌هاست و فرم را همان‌جا می‌گیرد.
import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useSession } from "@/components/session-context"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import { ReferralDialog } from "./referral-dialog"
import { formatJalali, fromIsoDateOnly, tehranInstant, toUtcIso } from "@/lib/date"
import { patientCreatePrefillFromQuery, toPersianDigits } from "@/lib/digits"
import { isOwnLineVisit, OWN_LINE_CLIENT_OWNERSHIP_ERROR } from "@/lib/line-visit"
import { PARTIAL_FILE_LABEL } from "@/lib/patient-file"
import { parseRialInput } from "@/lib/parse-rial"
import { usePatientSearch } from "@/lib/use-patient-search"
import type { CustomFieldDef } from "@/lib/custom-fields"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export type Provider = { id: string; name: string; lineId: string | null }
export type Service = { id: string; name: string; durationMin: number | null; lineId: string }
type PatientHit = { id: string; code: string; name: string; originLineId?: string | null }

export const CLEAR = " clear"

/** برچسب و کادر فیلدها — اندازه‌ها مستقیم از کارت `3b` */
const FIELD_LABEL = "text-[11px] font-normal text-muted-foreground"
// `data-[size=default]:h-8` خودِ `SelectTrigger` از یک `h-[46px]` ساده قوی‌تر
// است، پس ارتفاع طرح باید روی همان واریانت هم نوشته شود
const FIELD_BOX = "h-[46px] rounded-xl bg-muted text-[12.5px] data-[size=default]:h-[46px]"

export function AppointmentPanel({
  date,
  shiftLabel,
  time,
  timeChosen,
  duration,
  onDuration,
  providerId,
  onProvider,
  providers,
  services,
  prefillPatient,
  prefillRecall,
  prefillService,
  onSaved,
}: {
  /** روز انتخاب‌شده به `YYYY-MM-DD` میلادی؛ `null` یعنی هنوز روزی نیست */
  date: string | null
  shiftLabel: string | null
  time: string
  /** آیا کاربر خودش ساعتی زده یا فقط شیفت انتخاب شده */
  timeChosen: boolean
  duration: string
  onDuration: (v: string) => void
  providerId: string
  onProvider: (v: string) => void
  providers: Provider[]
  services: Service[]
  prefillPatient: string | null
  prefillRecall: string | null
  /** خدمتِ پیشنهادی از پیگیری؛ فقط اگر در فهرست مجازِ همین پنل باشد انتخاب می‌شود */
  prefillService: string | null
  onSaved: () => void
}) {
  const [patientId, setPatientId] = React.useState(prefillPatient ?? "")
  const [patientLabel, setPatientLabel] = React.useState("")
  // مالکیت پرونده — برای قاعدهٔ «ویزیت مراجع لاین» (v1.82)
  const [patientLineId, setPatientLineId] = React.useState<string | null>(null)
  const [patientQuery, setPatientQuery] = React.useState("")
  const {
    rows: patientHits,
    searching: patientSearching,
    error: patientSearchError,
    hasMore: patientHasMore,
    loadMore: loadMorePatients,
  } = usePatientSearch<PatientHit>(patientQuery)
  const session = useSession()
  /** توضیح نوبت (۲۰۲۶-۱۰-۱۰) — جای انتخاب خدمت؛ خدمت داخل اتاق ثبت می‌شود */
  const [note, setNote] = React.useState("")
  const [prefillServiceDismissed, setPrefillServiceDismissed] = React.useState(false)
  const submitting = React.useRef(false)
  const durationEdited = React.useRef(false)
  const prefillDurationApplied = React.useRef<string | null>(null)
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])
  const [custom, setCustom] = React.useState<Record<string, unknown>>({})
  const [pending, setPending] = React.useState(false)
  const [partialOpen, setPartialOpen] = React.useState(false)
  const [partialName, setPartialName] = React.useState("")
  const [partialPhone, setPartialPhone] = React.useState("")
  const [partialPending, setPartialPending] = React.useState(false)

  // طرح `3b` این‌ها را ندارد؛ جمع می‌مانند تا پانل در حالت عادی همان طرح باشد
  const [showExtras, setShowExtras] = React.useState(false)
  const [hasPrepaid, setHasPrepaid] = React.useState(false)
  const [prepaid, setPrepaid] = React.useState("")
  const [depositMethod, setDepositMethod] = React.useState<"pos" | "transfer">("pos")
  const [remindSms, setRemindSms] = React.useState(true)
  /** «مراجع خود لاین» (v2.06) — بدون خدمت و حسابداری؛ توضیح اختیاری */
  const [ownLineClient, setOwnLineClient] = React.useState(false)
  const prepaidRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=appointment")
      .then(setDefs)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  React.useEffect(() => {
    if (!prefillPatient) return
    apiFetch<{ id: string; code: string; name: string; originLineId: string | null }>(`/api/v1/patients/${prefillPatient}`)
      .then((p) => {
        setPatientLabel(`${p.name} (${p.code})`)
        setPatientLineId(p.originLineId ?? null)
      })
      // بی‌صدا رد نشود — وگرنه کاربر برای بیماری که نامش را ندیده نوبت ثبت می‌کند
      .catch((e: Error) => {
        setPatientId("")
        toast.error(e.message)
      })
  }, [prefillPatient])

  /** جست‌وجو ته‌نشین شد و هیچ پرونده‌ای نبود — نه «هنوز در حال تایپ» */
  // جست‌وجوی شکست‌خورده «پیدا نشد» نیست — وگرنه به ساخت پروندهٔ تکراری هل می‌داد
  const noPatientFound =
    patientQuery.trim() !== "" && !patientSearching && !patientSearchError && patientHits.length === 0

  // `services` از والد بعد از فیلتر لاین می‌آید و endpoint هم فقط خدمت و لاین
  // فعال را می‌دهد. بنابراین شناسهٔ URL هرگز خدمت پنهان یا خارج از مجوز را تحمیل نمی‌کند.
  const availablePrefillService = prefillService
    ? services.find((service) => service.id === prefillService)
    : undefined
  // خدمتِ پیگیری بی‌صدا همراه نوبت می‌رود تا بستنِ پیگیری درست بماند
  const selectedServiceId = prefillServiceDismissed ? "" : (availablePrefillService?.id ?? "")

  React.useEffect(() => {
    if (
      !availablePrefillService?.durationMin ||
      prefillServiceDismissed ||
      prefillDurationApplied.current === availablePrefillService.id
    ) {
      return
    }

    // انتخاب URL پس از رسیدن فهرست خدمت‌ها معلوم می‌شود. زمان‌دار بودن این
    // به‌روزرسانی، و پرچمِ ویرایش، مانع بازنویسی مدتِ تایپ‌شده توسط کاربر است.
    const timeout = window.setTimeout(() => {
      if (durationEdited.current) return
      onDuration(String(availablePrefillService.durationMin))
      prefillDurationApplied.current = availablePrefillService.id
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [availablePrefillService, onDuration, prefillServiceDismissed])

  function reset() {
    setPatientId("")
    setPatientLabel("")
    setPatientLineId(null)
    setNote("")
    setOwnLineClient(false)
    setPrefillServiceDismissed(true)
    setCustom({})
    setHasPrepaid(false)
    setPrepaid("")
    setDepositMethod("pos")
    setRemindSms(true)
    setShowExtras(false)
  }

  // پیش‌فرض نیم‌ساعت (تصمیم مالک ۲۰۲۶-۰۸-۱۱) — همان گام شبکهٔ ساعت‌ها
  const minutes = Number(duration) || 30
  const day = date ? fromIsoDateOnly(date) : null
  // شیفت هم شرط است: بدون آن `time` به ساعتِ دیواریِ لحظهٔ باز‌شدن صفحه برمی‌گشت
  // و نوبت روی ساعتی بیرون از هر شیفت ثبت می‌شد، در حالی که خودِ پانل می‌نوشت
  // «هنوز شیفتی انتخاب نشده»
  /** پزشک + زمان + توضیح (۲۰۲۶-۱۰-۱۰): ارائه‌دهنده لازم است، خدمت نه */
  const pickedProvider = providerId && providerId !== CLEAR ? providers.find((p) => p.id === providerId) : undefined
  // مراجع خودِ لاین پیش ارائه‌دهندهٔ همان لاین — شرط روشن‌بودن گزینهٔ صریح (v2.06)
  const canOwnLineClient = Boolean(pickedProvider && isOwnLineVisit(patientLineId, pickedProvider.lineId))
  // مشتق: اگر شرط از بین برود چک‌باکس پنهان می‌شود ولی state خام ممکن است true بماند
  const bookingOwnLineClient = canOwnLineClient && ownLineClient
  const noteText = note.trim()
  const ready = Boolean(
    patientId && pickedProvider && day && shiftLabel && (bookingOwnLineClient || noteText),
  )

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (pending || submitting.current) return
    if (!patientId) return toast.error("بیمار را انتخاب کنید")
    if (!pickedProvider) return toast.error("اول ارائه‌دهنده را انتخاب کنید")
    if (!bookingOwnLineClient && !noteText) return toast.error("توضیح نوبت را بنویسید")
    if (!day) return toast.error("ابتدا روز را انتخاب کنید")
    if (!shiftLabel) return toast.error("ابتدا شیفت را انتخاب کنید")
    if (minutes <= 0) return toast.error("مدت نوبت را وارد کنید")
    // مبلغ خالی با گزینهٔ روشن یعنی کاربر عدد را جا انداخته، نه اینکه صفر خواسته
    const prepaidAmount = bookingOwnLineClient ? 0 : hasPrepaid ? (parseRialInput(prepaid) ?? 0) : 0
    if (!bookingOwnLineClient && hasPrepaid && prepaidAmount <= 0)
      return toast.error("مبلغ پیش‌پرداخت باید عددی صحیح و بزرگ‌تر از صفر باشد")

    const startsAt = tehranInstant(day, time)
    if (!startsAt) return toast.error("ساعت شروع نامعتبر است")
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000)

    submitting.current = true
    setPending(true)
    try {
      await apiFetch("/api/v1/appointments", {
        method: "POST",
        body: {
          patientId,
          note: noteText || null,
          ownLineClient: bookingOwnLineClient || undefined,
          providerId: pickedProvider.id,
          startsAt: toUtcIso(startsAt),
          endsAt: toUtcIso(endsAt),
          recallId: prefillRecall ?? undefined,
          prepaidAmount,
          ...(prepaidAmount > 0 ? { depositMethod } : {}),
          remindSms,
          custom,
        },
      })
      toast.success(prefillRecall ? "نوبت ثبت شد و پیگیری بسته شد" : "نوبت ثبت شد")
      reset()
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  /** مبلغ پیش‌پرداخت با جداکنندهٔ هزارگان و ارقام فارسی — `۵٬۰۰۰٬۰۰۰ ریال` */
  const prepaidLabel = React.useMemo(() => {
    const n = parseRialInput(prepaid)
    if (n == null) return "—"
    return `${toPersianDigits(n.toLocaleString("en-US").replace(/,/g, "٬"))} ریال`
  }, [prepaid])

  // Default remindSms is on — dirty only when the user turns it off (or fills other fields).
  const formDirty = Boolean(
    patientId || note.trim() || hasPrepaid || ownLineClient || !remindSms || Object.keys(custom).length,
  )
  const guardPushedRef = React.useRef(false)
  const skipPopRef = React.useRef(false)
  React.useEffect(() => {
    if (!formDirty) {
      if (guardPushedRef.current) {
        skipPopRef.current = true
        guardPushedRef.current = false
        window.history.back()
      }
      return
    }
    const leaveMessage = "فرم نوبت پر شده است. بدون ثبت خارج می‌شوید؟"
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    const detachGuards = () => {
      window.removeEventListener("beforeunload", onBeforeUnload)
      document.removeEventListener("click", onDocClick, true)
      window.removeEventListener("popstate", onPopState)
    }
    // In-app <Link> / <a> leave — confirm (refresh already covered by beforeunload).
    const onDocClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]")
      if (!a) return
      const href = a.getAttribute("href")
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return
      if (a.getAttribute("target") === "_blank") return
      if (!window.confirm(leaveMessage)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    // Browser/app back: keep a same-URL guard entry on top, then ask before the
    // second step actually leaves the page.
    const onPopState = () => {
      if (skipPopRef.current) {
        skipPopRef.current = false
        return
      }
      if (window.confirm(leaveMessage)) {
        guardPushedRef.current = false
        skipPopRef.current = true
        detachGuards()
        window.history.back()
        return
      }
      window.history.pushState({ ...(window.history.state ?? {}), appointmentFormGuard: true }, "", window.location.href)
      guardPushedRef.current = true
    }
    if (!guardPushedRef.current) {
      window.history.pushState({ ...(window.history.state ?? {}), appointmentFormGuard: true }, "", window.location.href)
      guardPushedRef.current = true
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    document.addEventListener("click", onDocClick, true)
    window.addEventListener("popstate", onPopState)
    return () => {
      detachGuards()
    }
  }, [formDirty])

  return (
    <form
      onSubmit={onSubmit}
      // کارت است، نه ستونِ چسبیده به لبه: همان فاصلهٔ کارت شیفت از حاشیه، و
      // ته‌اش هم‌ترازِ ته کارت‌های شیفت (خواستهٔ مالک)
      className="flex flex-col overflow-hidden rounded-2xl border bg-card lg:h-full lg:min-h-0 lg:w-[420px] lg:flex-none"
    >
      <div className="border-b px-[26px] py-[22px]">
        <div className="text-[18px] font-medium">افزودن نوبت</div>
        <div className="mt-1 text-[12px] text-muted-foreground">
          {shiftLabel
            ? `به شیفت ${shiftLabel} — ${timeChosen ? toPersianDigits(time) : "ساعتی انتخاب نشده"}`
            : "هنوز شیفتی انتخاب نشده"}
        </div>
        {prefillRecall && (
          <p className="mt-2 rounded-lg bg-status-booked-bg px-2.5 py-1.5 text-[11px] leading-5 text-status-booked-fg">
            ثبت این نوبت، پیگیری مربوط را می‌بندد.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-4 px-[26px] py-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <div>
          <div className="mb-[7px] text-[11px] text-muted-foreground">زمان</div>
          <div
            className={`flex h-[46px] items-center justify-between gap-2 rounded-xl px-3.5 ${
              day && shiftLabel
                ? "border border-primary/35 bg-primary/7"
                : "border border-dashed border-input"
            }`}
          >
            <span
              className={`truncate text-[12.5px] ${
                day && shiftLabel ? "font-medium text-accent-foreground" : "text-status-canceled"
              }`}
            >
              {day && shiftLabel
                ? `${formatJalali(day, "EEEE d")} · شیفت ${shiftLabel}`
                : "روز و شیفت را از کنار انتخاب کنید"}
            </span>
            <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
              {shiftLabel ? (timeChosen ? toPersianDigits(time) : "اولین ساعت خالی") : ""}
            </span>
          </div>
        </div>

        <div className="space-y-[7px]">
          <Label htmlFor="ap-patient" className={FIELD_LABEL}>
            بیمار
          </Label>
          {patientId ? (
            <div className="flex h-[46px] items-center justify-between gap-2 rounded-xl border bg-card px-3.5 text-[12.5px]">
              <span className="truncate">{patientLabel || "…"}</span>
              <button
                type="button"
                onClick={() => {
                  setPatientId("")
                  setPatientLabel("")
                  setPatientLineId(null)
                }}
                className="shrink-0 text-[12px] text-accent-foreground hover:underline"
              >
                تغییر
              </button>
            </div>
          ) : (
            <div className="relative">
              <Input
                id="ap-patient"
                placeholder="جست‌وجوی نام یا کد بیمار"
                value={patientQuery}
                onChange={(e) => setPatientQuery(e.target.value)}
                className={FIELD_BOX}
              />
              {patientHits.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border bg-popover shadow-lg">
                  {patientHits.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className="block w-full px-3 py-2 text-start text-[12.5px] hover:bg-surface-hover"
                      onClick={() => {
                        setPatientId(p.id)
                        setPatientLabel(`${p.name} (${p.code})`)
                        setPatientLineId(p.originLineId ?? null)
                        setPatientQuery("")
                      }}
                    >
                      {p.name}{" "}
                      <span dir="ltr" className="text-[11px] text-muted-foreground">
                        {p.code}
                      </span>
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
              {/* شمارهٔ ناشناس: منشی پروندهٔ نیمه‌باز (نام+تلفن) می‌سازد؛ لاین
                  همان «معرفی به منشی» است (`POST /patients` نقش line ندارد). */}
              {patientSearchError && (
                <p role="alert" className="mt-1.5 text-[11.5px] text-destructive">
                  جست‌وجو انجام نشد: {patientSearchError}
                </p>
              )}
              {noPatientFound && (
                <div className="mt-1.5 rounded-xl border border-dashed border-input px-3.5 py-3 text-[11.5px]/[1.8] text-muted-foreground">
                  <p className="text-status-canceled-fg">پرونده‌ای با این مشخصات نیست.</p>
                  {session.role === "line" ? (
                    <>
                      <p>پرونده را منشی می‌سازد — نام و شماره را برایش بفرستید.</p>
                      <div className="mt-2">
                        <ReferralDialog />
                      </div>
                    </>
                  ) : (
                    <div className="mt-2 flex flex-col gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const prefill = patientCreatePrefillFromQuery(patientQuery.trim())
                          setPartialName(prefill.name)
                          setPartialPhone(prefill.phone)
                          setPartialOpen(true)
                        }}
                      >
                        ساخت پروندهٔ {PARTIAL_FILE_LABEL} (نام و موبایل)
                      </Button>
                      <Link
                        href={`/patients?q=${encodeURIComponent(patientQuery.trim())}`}
                        className="text-[12px] text-accent-foreground hover:underline"
                      >
                        یا پروندهٔ کامل در «بیماران»
                      </Link>
                    </div>
                  )}
                </div>
              )}
              <Dialog open={partialOpen} onOpenChange={setPartialOpen}>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>پروندهٔ {PARTIAL_FILE_LABEL}</DialogTitle>
                    <DialogDescription>
                      فقط نام و موبایل برای نوبت کافی است. قبل از ثبت خدمت باید پرونده کامل شود.
                    </DialogDescription>
                  </DialogHeader>
                  <form
                    className="flex flex-col gap-4"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      setPartialPending(true)
                      try {
                        const row = await apiFetch<{
                          id: string
                          code: string
                          name: string
                          originLineId: string | null
                        }>("/api/v1/patients", {
                          method: "POST",
                          body: {
                            name: partialName,
                            phone: partialPhone,
                            fileStatus: "partial",
                          },
                        })
                        setPatientId(row.id)
                        setPatientLabel(`${row.name} (${row.code})`)
                        setPatientLineId(row.originLineId ?? null)
                        setPatientQuery("")
                        setPartialOpen(false)
                        toast.success(`پروندهٔ ${PARTIAL_FILE_LABEL} ساخته شد`)
                      } catch (err) {
                        toast.error((err as Error).message)
                      } finally {
                        setPartialPending(false)
                      }
                    }}
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="ap-partial-name">نام</Label>
                      <Input
                        id="ap-partial-name"
                        value={partialName}
                        onChange={(e) => setPartialName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ap-partial-phone">موبایل</Label>
                      <Input
                        id="ap-partial-phone"
                        dir="ltr"
                        className="text-right"
                        value={partialPhone}
                        onChange={(e) => setPartialPhone(e.target.value)}
                        required
                      />
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={partialPending}>
                        {partialPending ? "در حال ثبت…" : "ثبت و انتخاب"}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          )}
        </div>

        {/* T-19 / owner: گزینه فقط با مالکیت هم‌لاین فعال است؛ وگرنه با راهنما غیرفعال */}
        {patientId && pickedProvider && (
          <label
            className={`flex items-start gap-2.5 rounded-xl bg-muted/60 px-3.5 py-3 ${
              canOwnLineClient ? "cursor-pointer" : "cursor-not-allowed opacity-80"
            }`}
          >
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-foreground disabled:opacity-60"
              checked={bookingOwnLineClient}
              disabled={!canOwnLineClient}
              aria-disabled={!canOwnLineClient}
              onChange={(e) => {
                if (!canOwnLineClient) return
                const on = e.target.checked
                setOwnLineClient(on)
                if (on) {
                  setHasPrepaid(false)
                  setPrepaid("")
                }
              }}
            />
            <span className="min-w-0">
              <span className="block text-[12.5px] font-medium">مراجع خود لاین</span>
              <span className="mt-0.5 block text-[11px] leading-5 text-muted-foreground">
                {canOwnLineClient
                  ? "بدون خدمت، بدون چک‌این و چک‌اوت، بدون اثر در صندوق و تسویه. توضیح اختیاری است."
                  : OWN_LINE_CLIENT_OWNERSHIP_ERROR}
              </span>
            </span>
          </label>
        )}

        <div className="space-y-[7px]">
          <Label htmlFor="ap-note" className={FIELD_LABEL}>
            توضیح نوبت{" "}
            {!bookingOwnLineClient && <span className="text-destructive">*</span>}
            {bookingOwnLineClient && <span className="font-normal text-muted-foreground">(اختیاری)</span>}
          </Label>
          <textarea
            id="ap-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            required={!bookingOwnLineClient}
            aria-required={!bookingOwnLineClient}
            rows={3}
            placeholder={
              bookingOwnLineClient ? "یادداشت اختیاری برای این نوبت…" : "مثلاً: تزریق ژل، مشاوره لیزر…"
            }
            className="w-full resize-y rounded-xl border-0 bg-muted px-3.5 py-2.5 text-[12.5px] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {selectedServiceId && (
            <p className="text-[11px] text-muted-foreground">
              پیگیری مربوط به: {availablePrefillService?.name}
            </p>
          )}
          {!bookingOwnLineClient && (
            <p className="text-[11px] text-muted-foreground">خدمت‌ها داخل اتاق، در صفحهٔ ویزیت ثبت می‌شوند.</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0 space-y-[7px]">
            <Label htmlFor="ap-provider" className={FIELD_LABEL}>
              ارائه‌دهنده
            </Label>
            <Select value={providerId} onValueChange={onProvider}>
              <SelectTrigger id="ap-provider" className={`w-full ${FIELD_BOX}`}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CLEAR}>— بدون انتخاب —</SelectItem>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-[7px]">
            <Label htmlFor="ap-duration" className={FIELD_LABEL}>
              مدت (دقیقه)
            </Label>
            <Input
              id="ap-duration"
              type="number"
              dir="ltr"
              min={15}
              // نیم‌ساعت گام طبیعی کلینیک است؛ مدت دلخواه همچنان قابل تایپ است
              step={15}
              value={duration}
              onChange={(e) => {
                durationEdited.current = true
                onDuration(e.target.value)
              }}
              required
              className={FIELD_BOX}
            />
          </div>
        </div>

        {/* کادر خط‌چین طرح — تا وقتی ساعتی انتخاب نشده همین‌جا می‌ماند */}
        {!timeChosen && (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-input p-5 text-center">
            <span className="size-9 rounded-xl border-[1.5px] border-input" aria-hidden />
            <span className="text-[13px] font-medium text-status-canceled-fg">
              ساعت آزاد را از شیفت بزنید
            </span>
            <span className="max-w-[230px] text-[11.5px]/[1.7] text-status-canceled">
              یا فقط شیفت را انتخاب کنید تا در اولین ساعت خالی ثبت شود
            </span>
          </div>
        )}

        {/* طرح `3b` این سه را ندارد، ولی قرارداد لازمشان دارد (پیش‌پرداخت
            اختیاری، ترجیح یادآوری، فیلد سفارشی). پس تا کاربر نخواهد جمع می‌مانند. */}
        <button
          type="button"
          onClick={() => setShowExtras((v) => !v)}
          aria-expanded={showExtras}
          className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-input px-3.5 py-2.5 text-[12.5px] text-status-canceled-fg transition-colors hover:border-primary hover:text-accent-foreground max-md:min-h-[44px]"
        >
          گزینه‌های بیشتر
          <span className="text-[11px] text-muted-foreground">
            {showExtras ? "بستن" : "پیش‌پرداخت · یادآوری"}
          </span>
        </button>

        {showExtras && (
          <>
            {!bookingOwnLineClient && (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor="ap-prepaid" className="text-[12.5px]">
                  پیش‌پرداخت
                </Label>
                {hasPrepaid ? (
                  <span dir="ltr" className="text-[12.5px] font-medium tabular-nums">
                    {prepaidLabel}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setHasPrepaid(true)
                      queueMicrotask(() => prepaidRef.current?.focus())
                    }}
                    className="text-[12px] text-accent-foreground hover:underline"
                  >
                    افزودن
                  </button>
                )}
              </div>
              {hasPrepaid && (
                <>
                  <Input
                    id="ap-prepaid"
                    ref={prepaidRef}
                    aria-label="مبلغ پیش‌پرداخت به ریال"
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="۱٬۰۰۰٬۰۰۰ ریال"
                    value={prepaid}
                    onChange={(e) => setPrepaid(e.target.value)}
                    className={FIELD_BOX}
                  />
                  <div className="space-y-1.5" role="group" aria-label="روش پرداخت بیعانه">
                    <span className="text-[11px] text-muted-foreground">روش پرداخت بیعانه</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["pos", "transfer"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={depositMethod === m}
                          onClick={() => setDepositMethod(m)}
                          className={`h-9 rounded-lg border text-[11.5px] transition-colors ${
                            depositMethod === m
                              ? "border-primary bg-primary/7 font-medium"
                              : "hover:bg-surface-hover"
                          }`}
                        >
                          {PAYMENT_METHOD_LABEL[m]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11px] text-muted-foreground">
                      ماندهٔ نقدی همین ویزیت را کم می‌کند. لغو نوبت بیعانه را خودکار به کارت/نقد
                      برنمی‌گرداند — با کیف پول فقط قفل برداشته می‌شود و اعتبار می‌ماند. غیبت را
                      مدیر در صندوق تصمیم می‌گیرد.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setHasPrepaid(false)
                        setPrepaid("")
                        setDepositMethod("pos")
                      }}
                      className="min-h-11 shrink-0 rounded-lg border px-3 text-[12px] text-muted-foreground hover:bg-surface-hover"
                    >
                      حذف
                    </button>
                  </div>
                </>
              )}
            </div>
            )}

            <fieldset className="rounded-xl border p-3.5">
              <legend className="px-1 text-[11px] text-muted-foreground">یادآوری</legend>
              <button
                type="button"
                role="switch"
                aria-checked={remindSms}
                onClick={() => setRemindSms(!remindSms)}
                className={`rounded-full border px-3.5 py-1.5 text-[12px] transition-colors ${
                  remindSms
                    ? "border-primary bg-primary/10 text-accent-foreground"
                    : "text-muted-foreground hover:bg-surface-hover"
                }`}
              >
                یادآوری پیامکی
              </button>
              <p className="mt-2 text-[11px] text-muted-foreground">
                روشن کردن اینجا پیامک نمی‌فرستد. این کلید تأیید ثبت نوبت و یادآوری را هم کنترل می‌کند؛ ارسال یادآوری فقط با دکمهٔ فهرست فردا است و کلیدهای مربوط در تنظیمات هم باید روشن باشند.
              </p>
            </fieldset>

            <CustomFieldsForm defs={defs} values={custom} onChange={setCustom} />
          </>
        )}
      </div>

      {/* پای ثابت مثل طرح: «افزودن نوبت» کشیده و کادردار، «پاک‌کردن» ۹۶ پیکسل */}
      <div className="shrink-0 border-t px-[26px] py-[18px]">
        <div className="flex gap-2.5">
          <button
            type="submit"
            disabled={pending || !ready}
            className="h-12 flex-1 rounded-xl border border-primary bg-primary/8 text-[14px] font-medium text-accent-foreground transition-colors hover:bg-primary/16 disabled:opacity-45"
          >
            {pending ? "در حال ثبت…" : "افزودن نوبت"}
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={pending}
            className="h-12 w-24 rounded-xl bg-background text-[13px] text-status-canceled-fg transition-colors hover:bg-surface-sunken"
          >
            پاک‌کردن
          </button>
        </div>
        {!ready && (
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            بیمار، ارائه‌دهنده، توضیح و روز لازم است
          </p>
        )}
      </div>
    </form>
  )
}
