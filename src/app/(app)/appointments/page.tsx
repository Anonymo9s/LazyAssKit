"use client"

// صفحهٔ نوبت‌ها = خودِ کارت `3b`.
//
// در طرح، «افزودن نوبت» یک مودال نیست: ستون ۴۲۰ پیکسلیِ همیشه‌روی‌صفحه است
// کنار ستون انتخاب زمان. پس مودال حذف شد و صفحه همان دو ستون را دارد:
// سمت راست سربرگ و نوار روز و دو کارت شیفت، سمت چپ پانل ثبت.
import * as React from "react"
import { Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ChevronRight, ChevronLeft } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useSession } from "@/components/session-context"
import { Skeleton } from "@/components/design-bits"
import {
  formatJalali,
  saturdayOf,
  tehranIsoDate,
  tehranNow,
  tehranTimeOfDay,
  toIsoDateOnly,
} from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { occupiesSlot, type AppointmentStatus } from "@/lib/appointment"
import { shiftSlots } from "@/lib/shifts"
import { Button } from "@/components/ui/button"
import {
  DayStrip,
  HourRow,
  ShiftCardHeader,
  type Availability,
  type BookedSlot,
  type DayAvailability,
  type ShiftAvailability,
  type Slot,
} from "./appointment-time-picker"
import { CancelDialog } from "./cancel-dialog"
import { DepositHoldDialog } from "./deposit-hold-dialog"
import { AppointmentPanel, CLEAR, type Provider, type Service } from "./appointment-panel"
import { ReferralDialog } from "./referral-dialog"
import { ShiftSchedule } from "./shift-schedule"

/**
 * شبکهٔ ساعت‌ها **ثابت** نیم‌ساعته است و به مدت نوبت کاری ندارد.
 * پیش‌تر گام شبکه خودِ مدت بود، پس عوض‌کردن مدت به ۳۰ کل ردیف‌ها و ساعت‌هایشان
 * را جابه‌جا می‌کرد — همان باگی که مالک دید (۲۰۲۶-۰۸-۱۱).
 */
const SLOT_STEP_MIN = 30
const DEFAULT_DURATION_MIN = 30

const slotInstant = (isoDate: string, hhmm: string) => new Date(`${isoDate}T${hhmm}:00+03:30`)

export default function AppointmentsPage() {
  return (
    <Suspense>
      <AppointmentsView />
    </Suspense>
  )
}

function AppointmentsView() {
  const session = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const prefillPatient = searchParams.get("patient")
  const prefillRecall = searchParams.get("recall")
  const prefillService = searchParams.get("service")

  const [weekOffset, setWeekOffset] = React.useState(0)
  const [pickedDate, setPickedDate] = React.useState<string | null>(null)
  const [pickedKey, setPickedKey] = React.useState<string | null>(null)
  const [time, setTime] = React.useState(() => tehranTimeOfDay(new Date()))
  const [timeChosen, setTimeChosen] = React.useState(false)
  const [duration, setDuration] = React.useState(String(DEFAULT_DURATION_MIN))
  const [providerId, setProviderId] = React.useState(CLEAR)

  const [availability, setAvailability] = React.useState<Availability | null>(null)
  /** شکست بارگذاری ≠ اسکلت بی‌پایان بدون تلاش دوباره */
  const [availabilityError, setAvailabilityError] = React.useState<string | null>(null)
  const [services, setServices] = React.useState<Service[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [canceling, setCanceling] = React.useState<BookedSlot | null>(null)
  const [depositEditing, setDepositEditing] = React.useState<BookedSlot | null>(null)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const dayStripRef = React.useRef<HTMLDivElement>(null)
  const scheduleRef = React.useRef<HTMLDivElement>(null)
  /** نوبتِ «در دست جابه‌جایی» (v1.32) — تا انتخاب ساعت مقصد روی صفحه می‌ماند */
  const [moving, setMoving] = React.useState<BookedSlot | null>(null)
  const [busy, setBusy] = React.useState(false)
  /** فقط مدیر و فقط وقتی روزِ نوبت عوض می‌شود: پرداخت‌های نوبت هم به صندوق روز جدید می‌روند */
  const [movePayments, setMovePayments] = React.useState(true)
  // با `?schedule=1` باز می‌شود تا «دیدن برنامهٔ شیفت» داشبورد مدیر مستقیم
  // همین بخش را بیاورد، نه صفحه‌ای که باید یک کلیک دیگر هم بخورد
  const [showSchedule, setShowSchedule] = React.useState(searchParams.get("schedule") === "1")
  const [reloadKey, setReloadKey] = React.useState(0)

  const weekAnchor = React.useMemo(() => {
    const sat = saturdayOf(tehranNow())
    return new Date(sat.getFullYear(), sat.getMonth(), sat.getDate() + weekOffset * 7)
  }, [weekOffset])

  React.useEffect(() => {
    let stale = false
    apiFetch<Availability>(`/api/v1/appointments/availability?week=${toIsoDateOnly(weekAnchor)}`)
      .then((a) => {
        if (stale) return
        setAvailability(a)
        setAvailabilityError(null)
      })
      .catch((e: Error) => {
        if (stale) return
        toast.error(e.message)
        setAvailabilityError(e.message)
        setAvailability(null)
      })
    return () => {
      stale = true
    }
  }, [weekAnchor, reloadKey])

  React.useEffect(() => {
    apiFetch<Service[]>("/api/v1/services")
      .then(setServices)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  /**
   * نوبتِ **قطعی** فقط داخل لاین خودِ کاربر (تصمیم مالک ۲۰۲۶-۰۸-۱۶) — گاردِ
   * قطعی‌اش `403`ِ `POST /appointments` است، این فقط فهرست را با آن یکی
   * می‌کند تا کاربر گزینه‌ای نبیند که رد می‌شود.
   *
   * شکلِ `fail-closed` مثل `reception`: لاینِ بدونِ `lineId` فهرستِ خالی
   * می‌گیرد، نه همه‌چیز. ارائه‌دهندهٔ بی‌لاین مالِ هیچ لاینی نیست و می‌ماند —
   * همان استثنایی که سرور هم قائل است.
   */
  const mine = session.role !== "line"
  const panelServices = React.useMemo(
    () => services.filter((s) => mine || s.lineId === session.lineId),
    [services, mine, session.lineId],
  )
  const panelProviders = React.useMemo(
    () => providers.filter((p) => mine || p.lineId === null || p.lineId === session.lineId),
    [providers, mine, session.lineId],
  )

  /** لیزر کلینیک: هر انتخاب روی لاین واحد لیزر → خودِ واحد لیزر (LAZ-68) */
  const selectProvider = React.useCallback(
    (id: string) => {
      if (id === CLEAR) {
        setProviderId(CLEAR)
        return
      }
      const picked = providers.find((p) => p.id === id)
      const laserUnit = providers.find((p) => p.name.trim() === "واحد لیزر")
      if (picked?.lineId && laserUnit?.lineId && picked.lineId === laserUnit.lineId) {
        setProviderId(laserUnit.id)
        return
      }
      setProviderId(id)
    },
    [providers],
  )

  const days = React.useMemo(() => availability?.days ?? [], [availability])
  const today = tehranIsoDate(new Date())
  // روزِ انتخاب‌نشده مشتق است: امروز اگر باز باشد، وگرنه اولین روز باز هفته.
  // مشتق‌کردن یعنی نه `setState` در `effect` لازم است نه صفحه خالی می‌ماند.
  const activeDay =
    days.find((d) => d.date === pickedDate && !d.closed) ??
    days.find((d) => d.date === today && !d.closed) ??
    days.find((d) => !d.closed) ??
    null
  const activeShift = activeDay?.shifts.find((s) => s.key === pickedKey) ?? null

  // در حالت جابه‌جایی «پر بودن» باید با مدتِ خودِ نوبتِ در حالِ جابه‌جایی سنجیده
  // شود، نه مدتِ پنل ثبت — وگرنه نوبت ۹۰ دقیقه‌ای با پنجرهٔ ۳۰ دقیقه‌ای سبز
  // دیده می‌شد و سرور 409 می‌داد (یافتهٔ بازبینی)
  const minutes = moving
    ? Math.max(1, Math.round((Date.parse(moving.endsAt) - Date.parse(moving.startsAt)) / 60_000))
    : Number(duration) || DEFAULT_DURATION_MIN

  /** ساعت‌های یک شیفت روی روز جاری، با ردیف‌های همان بازه */
  const slotsOf = React.useCallback(
    (day: DayAvailability, shift: ShiftAvailability): Slot[] => {
      const picked = providerId === CLEAR ? null : providerId
      return shiftSlots(shift, SLOT_STEP_MIN).map((hhmm) => {
        const start = slotInstant(day.date, hhmm).getTime()
        // ردیف‌های خودِ خانه: نوبت‌هایی که با همین نیم‌ساعت هم‌پوشانی دارند
        const cellEnd = start + SLOT_STEP_MIN * 60_000
        const rows = shift.booked.filter(
          (b) => Date.parse(b.startsAt) < cellEnd && Date.parse(b.endsAt) > start,
        )
        // «پر بودن» ولی به بازهٔ **نوبت تازه** نگاه می‌کند، نه به خانه: نوبت
        // شصت‌دقیقه‌ای از ساعت ۱۱ تا ۱۲ می‌رود و باید تداخل ۱۱:۳۰ را هم ببیند
        const newEnd = start + minutes * 60_000
        return {
          time: hhmm,
          rows,
          // «پر» فقط خبر است نه قفل (v1.81): تداخلِ همان ارائه‌دهنده را نشان
          // می‌دهد تا منشی آگاهانه نوبت هم‌ساعت اضافه کند. سرور هم دیگر `409` نمی‌دهد.
          taken:
            picked !== null &&
            shift.booked.some(
              (b) =>
                b.providerId === picked &&
                occupiesSlot(b.status) &&
                Date.parse(b.startsAt) < newEnd &&
                Date.parse(b.endsAt) > start,
            ),
        }
      })
    },
    [minutes, providerId],
  )

  const slots = React.useMemo(
    () => (activeDay && activeShift ? slotsOf(activeDay, activeShift) : []),
    [activeDay, activeShift, slotsOf],
  )

  /**
   * ساعت مؤثر. عوض‌شدن ارائه‌دهنده یا مدت می‌تواند ساعت انتخابی را پر کند؛
   * مشتق‌کردن به‌جای نوشتن در `state` هم قاعدهٔ `setState` در `effect` را نمی‌شکند
   * هم کاربر را تا لحظهٔ ثبت با یک ساعتِ پر تنها نمی‌گذارد.
   */
  const effectiveTime = React.useMemo(() => {
    if (!slots.length) return time
    // ساعتِ انتخابی حتی اگر «پر» باشد می‌ماند (v1.81) — فقط باید در شیفت باشد
    return slots.some((s) => s.time === time) ? time : (slots[0]?.time ?? time)
  }, [slots, time])

  function pickShift(shift: ShiftAvailability) {
    setPickedKey(shift.key)
    if (time < shift.from || time >= shift.to) {
      setTime(shift.from)
      setTimeChosen(false)
    }
  }

  /** لغو نوبت با دلیل — تنها گذارِ وضعیتی که از این صفحه باقی ماند */
  function cancelAppointment(input: { status: AppointmentStatus; cancelReason: string }) {
    if (!canceling?.id) return
    setBusy(true)
    apiFetch(`/api/v1/appointments/${canceling.id}`, { method: "PATCH", body: input })
      .then(() => {
        setCanceling(null)
        setTimeChosen(false)
        setReloadKey((k) => k + 1)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(false))
  }

  React.useEffect(() => {
    const todayEl = dayStripRef.current?.querySelector('[data-day-today="1"]')
    todayEl?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" })
  }, [availability?.week])

  /**
   * جابه‌جایی نوبت (v1.32): همان `PATCH`ی که از روز اول زمان می‌پذیرفت، فقط
   * حالا از رابط صدا می‌خورد. مدت نوبت همان مدتِ قبلی می‌ماند؛ چک تداخل و
   * گاردِ بین‌لاینی سرِ جای خودش در سرور است و اینجا تکرار نمی‌شود.
   */
  const showMovePayments =
    session.role === "management" && !!moving && !!activeDay && tehranIsoDate(new Date(moving.startsAt)) !== activeDay.date

  function confirmMove() {
    if (!moving?.id || !activeDay || !timeChosen) return
    // عمداً `time` نه `effectiveTime`: اگر ساعتِ انتخابی وسطِ کار پر شود،
    // `effectiveTime` بی‌صدا به ساعتِ آزادِ بعدی می‌پرد و نوبت جایی می‌رفت که
    // کاربر نزده بود؛ اینجا سرور 409 بدهد بهتر از مقصدِ حدسی است (یافتهٔ بازبینی)
    const start = slotInstant(activeDay.date, time)
    const span = Date.parse(moving.endsAt) - Date.parse(moving.startsAt)
    setBusy(true)
    apiFetch(`/api/v1/appointments/${moving.id}`, {
      method: "PATCH",
      body: {
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + span).toISOString(),
        ...(showMovePayments ? { movePayments } : {}),
      },
    })
      .then(() => {
        toast.success("نوبت جابه‌جا شد")
        setMoving(null)
        setTimeChosen(false)
        setReloadKey((k) => k + 1)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(false))
  }

  const monthLabel = activeDay ? formatJalali(new Date(`${activeDay.date}T12:00:00+03:30`), "MMMM yyyy") : ""
  const weekTotal = days.reduce((n, d) => n + d.shifts.reduce((m, s) => m + s.count, 0), 0)

  return (
    // سربرگ صفحه یک نوار مستقل و تمام‌عرض است (مثل قاعدهٔ سربرگ در همهٔ
    // صفحه‌های طرح، README §3) — نه چیزی که فقط داخل ستون راست جا بگیرد.
    // زیرش دو ستونِ قدِ صفحه با اسکرول داخلی؛ در موبایل روی هم.
    <div className="flex flex-col lg:min-h-0 lg:flex-1">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-[26px] py-[22px]">
        <div>
          <div className="text-[18px] font-medium">انتخاب زمان</div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            {monthLabel}
            {weekTotal > 0 && ` · ${toPersianDigits(String(weekTotal))} نوبت این هفته`}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* فقط لاین: تنها نقشی که برای لاینِ دیگر نوبت قطعی نمی‌تواند بگذارد
              و به‌جایش معرفی می‌کند (تصمیم مالک ۲۰۲۶-۰۸-۱۶) */}
          {session.role === "line" && <ReferralDialog />}
          <Button variant="ghost" size="sm" onClick={() => setShowSchedule((v) => !v)}>
            {showSchedule ? "بستن برنامهٔ شیفت" : "برنامهٔ شیفت"}
          </Button>
          {/* کلید بخش‌بندی طرح: زمینهٔ فرورفته، خانهٔ فعال کارتِ سفیدِ کادردار.
              افق دیگر به دو هفته بسته نیست (v1.32): جلسهٔ لیزر ۴ تا ۸ هفته
              بعد رزرو می‌شود و دفترِ روزهای گذشته هم باید بازبینی‌شدنی باشد؛
              مسیرِ availability از اول هر هفته‌ای را می‌پذیرفت، فقط رابط بسته بود */}
          <div className="flex gap-1 rounded-xl bg-surface-sunken p-1">
            {[0, 1].map((o) => (
              <button
                key={o}
                type="button"
                aria-pressed={weekOffset === o}
                onClick={() => {
                  setPickedDate(null)
                  setPickedKey(null)
                  // بدون این، ساعتِ انتخابیِ هفتهٔ قبلی «انتخاب‌شده» می‌ماند و
                  // «تأیید جابه‌جایی» مقصدی را می‌زد که هرگز کلیک نشده (یافتهٔ بازبینی)
                  setTimeChosen(false)
                  setWeekOffset(o)
                }}
                className={`rounded-[9px] px-4 py-2 text-[12.5px] transition-colors max-md:min-h-[44px] ${
                  weekOffset === o
                    ? "border border-input bg-card font-medium"
                    : "text-status-canceled-fg hover:text-foreground"
                }`}
              >
                {o === 0 ? "این هفته" : "هفتهٔ بعد"}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label="هفتهٔ قبل"
            onClick={() => {
              setPickedDate(null)
              setPickedKey(null)
              setTimeChosen(false)
              setWeekOffset((o) => o - 1)
            }}
          >
            <ChevronRight className="size-4" />
          </Button>
          {/* بیرون از «این هفته / هفتهٔ بعد» برچسبِ فاصله لازم است، وگرنه کاربر
              نمی‌داند چند هفته دور شده */}
          {(weekOffset < 0 || weekOffset > 1) && (
            <span className="rounded-full bg-muted px-3 py-1.5 text-[11.5px] text-secondary-foreground tabular-nums">
              {weekOffset < 0
                ? `${toPersianDigits(String(-weekOffset))} هفته قبل`
                : `${toPersianDigits(String(weekOffset))} هفته بعد`}
            </span>
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label="هفتهٔ بعد"
            onClick={() => {
              setPickedDate(null)
              setPickedKey(null)
              setTimeChosen(false)
              setWeekOffset((o) => o + 1)
            }}
          >
            <ChevronLeft className="size-4" />
          </Button>
        </div>
      </header>

      {/* نوار جابه‌جایی (v1.32) — تا انتخاب ساعت مقصد بالای شبکه می‌ماند */}
      {moving && (
        <div className="flex flex-wrap items-center gap-3 border-b bg-status-booked-bg px-[26px] py-3 text-status-booked-fg">
          <span className="text-[12.5px]">
            جابه‌جایی نوبت <b>{moving.patientName ?? "رزرو"}</b> از{" "}
            {formatJalali(new Date(moving.startsAt), "d MMMM")}{" "}
            <span dir="ltr" className="tabular-nums">
              {toPersianDigits(tehranTimeOfDay(new Date(moving.startsAt)))}
            </span>
            {" — "}
            {timeChosen && activeDay ? (
              <>
                مقصد: {formatJalali(new Date(`${activeDay.date}T12:00:00+03:30`), "d MMMM")}{" "}
                <span dir="ltr" className="tabular-nums">
                  {toPersianDigits(time)}
                </span>
              </>
            ) : (
              "ساعت مقصد را از شبکه انتخاب کنید"
            )}
          </span>
          {showMovePayments && (
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={movePayments} onChange={(e) => setMovePayments(e.target.checked)} />
              پرداخت‌های این نوبت هم به صندوق روز جدید برود
            </label>
          )}
          <span className="ms-auto flex items-center gap-2">
            <Button
              size="sm"
              disabled={busy || !timeChosen}
              onClick={confirmMove}
              className="h-[32px] rounded-[9px] text-[12px]"
            >
              {busy ? "در حال جابه‌جایی…" : "تأیید جابه‌جایی"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setMoving(null)}
              className="h-[32px] rounded-[9px] text-[12px]"
            >
              انصراف
            </Button>
          </span>
        </div>
      )}

      <div className="flex flex-col lg:min-h-0 lg:flex-1">
        <div className="flex flex-col lg:min-h-0 lg:flex-1">
          {/* محو لبه در موبایل: هفت روز در ۳۵۰ پیکسل جا نمی‌شوند و بدون این
              نشانه، پنج‌شنبه و جمعه بی‌هیچ سرنخی بیرون کادر می‌مانند */}
          <div
            ref={dayStripRef}
            className="overflow-x-auto border-b bg-card px-[26px] py-[18px] max-md:[mask-image:linear-gradient(to_left,transparent_0,black_18px,black_calc(100%-18px),transparent_100%)]"
          >
            {availability ? (
              <DayStrip
                days={days}
                active={activeDay?.date ?? null}
                today={today}
                onPick={(day) => {
                  setPickedDate(day.date)
                  setPickedKey(null)
                  setTimeChosen(false)
                }}
              />
            ) : availabilityError ? (
              <div role="alert" className="flex flex-col items-center gap-2 py-4 text-center">
                <p className="text-[13px] font-medium">تقویم نوبت بارگذاری نشد</p>
                <p className="max-w-md text-[12px] text-muted-foreground">{availabilityError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAvailabilityError(null)
                    setReloadKey((n) => n + 1)
                  }}
                >
                  تلاش دوباره
                </Button>
              </div>
            ) : (
              <Skeleton className="h-[78px]" />
            )}
          </div>

          {showSchedule && (
            <div className="border-b bg-card px-[26px] py-4">
              <ShiftSchedule />
            </div>
          )}

          {/* دو کارت بزرگ شیفتِ همان روز، و کارت «افزودن نوبت» در همین ردیف.
              یک ردیف بودنشان یعنی هر سه دقیقاً یک فاصله از حاشیه دارند و ته‌شان
              هم‌تراز است — خواستهٔ مالک. */}
          <div
            ref={scheduleRef}
            className="flex flex-col gap-4 px-[26px] py-5 lg:min-h-0 lg:flex-1 lg:flex-row lg:overflow-hidden"
          >
            {!availability ? (
              availabilityError ? (
                <div
                  role="alert"
                  className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border bg-card py-16 text-center"
                >
                  <p className="text-[13.5px] font-medium">شیفت‌های هفته بارگذاری نشد</p>
                  <p className="max-w-md px-4 text-[12px] text-muted-foreground">{availabilityError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAvailabilityError(null)
                      setReloadKey((n) => n + 1)
                    }}
                  >
                    تلاش دوباره
                  </Button>
                </div>
              ) : (
                <Skeleton className="flex-1" />
              )
            ) : (
              (activeDay?.shifts ?? []).map((shift) => {
                const active = shift.key === activeShift?.key
                const rows = activeDay ? slotsOf(activeDay, shift) : []
                return (
                  <section
                    key={shift.key}
                    className={`flex flex-col overflow-hidden rounded-2xl bg-card transition-colors lg:min-h-0 lg:min-w-0 lg:flex-1 ${
                      active ? "border-[1.5px] border-primary" : "border"
                    }`}
                  >
                    {/* `README §4 States`: `hover` کارت را یک پله پرتر می‌کند،
                        نه سایه‌دار. شیفت انتخاب‌شده ته‌رنگ رنگ اصلی می‌گیرد. */}
                    <button
                      type="button"
                      onClick={() => pickShift(shift)}
                      aria-pressed={active}
                      className={`w-full text-start transition-colors ${
                        active ? "bg-primary/6" : "hover:bg-surface-hover"
                      }`}
                    >
                      <ShiftCardHeader shift={shift} />
                      {/* بدون این، کارت جمع‌شدهٔ موبایل شبیه یک کارت خواندنی
                          است و کاربر نمی‌فهمد ساعت‌ها زیرش پنهان‌اند */}
                      {!active && (
                        <span className="block px-[18px] pb-3 pt-2 text-[11.5px] text-accent-foreground md:hidden">
                          برای دیدن ساعت‌ها ضربه بزنید
                        </span>
                      )}
                    </button>
                    {/*
                     * موبایل: فقط ساعت‌های شیفتِ انتخاب‌شده رندر می‌شود، پس دو
                     * کارت شیفت عملاً دو تب می‌شوند. ارتفاع سند از ۲۲۶۸ پیکسل
                     * (۲٫۶ صفحه اسکرول برای انتخاب یک ساعت) به یک صفحه می‌رسد.
                     * هیچ چیزی حذف نشده — سربرگ شیفت دیگر همان‌جاست و با یک
                     * ضربه باز می‌شود.
                     */}
                    <ul
                      className={`flex flex-col gap-1.5 px-3.5 py-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto ${
                        active ? "" : "max-md:hidden"
                      }`}
                    >
                      {rows.length === 0 && (
                        <li className="rounded-[11px] border border-dashed border-input px-3 py-6 text-center text-[12.5px] text-status-canceled">
                          ساعت این شیفت خالی است
                        </li>
                      )}
                      {rows.map((slot) => (
                        <li key={slot.time} data-slot-time={slot.time}>
                          <HourRow
                            slot={slot}
                            picked={active && timeChosen && slot.time === effectiveTime}
                            onPick={() => {
                              pickShift(shift)
                              setTime(slot.time)
                              setTimeChosen(true)
                              queueMicrotask(() =>
                                panelRef.current?.scrollIntoView({
                                  behavior: "smooth",
                                  block: "start",
                                }),
                              )
                            }}
                            onCancel={setCanceling}
                            onDeposit={setDepositEditing}
                            onMove={(row) => {
                              setMoving(row)
                              setTimeChosen(false)
                            }}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })
            )}

            {/* ── کارت «افزودن نوبت» — همیشه روی صفحه، مثل طرح ───────────── */}
            <div ref={panelRef} className="min-w-0">
              <AppointmentPanel
                date={activeDay?.date ?? null}
                shiftLabel={activeShift?.label ?? null}
                time={effectiveTime}
                timeChosen={timeChosen}
                duration={duration}
                onDuration={setDuration}
                providerId={providerId}
                onProvider={selectProvider}
                providers={panelProviders}
                services={panelServices}
                prefillPatient={prefillPatient}
                prefillRecall={prefillRecall}
                prefillService={prefillService}
                onSaved={() => {
                  // پیش‌پرکن مصرف شد — ماندنش یعنی نوبت بعدی همان یادآوریِ بسته‌شده را دوباره می‌بندد
                  if (prefillPatient || prefillRecall || prefillService) router.replace("/appointments")
                  setTimeChosen(false)
                  setReloadKey((k) => k + 1)
                  if (window.matchMedia("(max-width: 1023px)").matches) {
                    queueMicrotask(() =>
                      requestAnimationFrame(() =>
                        requestAnimationFrame(() => {
                          const slotEl = scheduleRef.current?.querySelector<HTMLElement>(
                            `[data-slot-time="${effectiveTime}"]`,
                          )
                          ;(slotEl ?? scheduleRef.current)?.scrollIntoView({
                            behavior: "smooth",
                            block: slotEl ? "center" : "start",
                          })
                        }),
                      ),
                    )
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {canceling && (
        <CancelDialog
          allowNoShow={canceling.status !== "in_visit"}
          patientName={canceling.patientName ?? "رزرو"}
          time={toPersianDigits(tehranTimeOfDay(new Date(canceling.startsAt)))}
          busy={busy}
          depositAmount={canceling.depositAmount ?? 0}
          onClose={() => setCanceling(null)}
          onConfirm={cancelAppointment}
        />
      )}
      <DepositHoldDialog
        row={depositEditing}
        open={Boolean(depositEditing)}
        onOpenChange={(open) => {
          if (!open) setDepositEditing(null)
        }}
        onDone={() => setReloadKey((k) => k + 1)}
      />
    </div>
  )
}
