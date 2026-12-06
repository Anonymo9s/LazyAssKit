"use client"

// صندوق روز — طرح `8b` «صف تسویه»: کلید بخش‌بندی، کارت-ردیف تک‌خطی با آواتار و
// نوار پیشرفت پرداخت، نوار جمع‌ها، و ریل همیشه‌بازِ دریافت وجه سمت چپ.
//
// قاعدهٔ طرح: **بستن روز تا وقتی یک ریال باقی‌مانده هست ممنوع است.**
//
// v1.30 سه چیز اضافه کرد:
// - ناوبری روز: صندوق دیگر فقط «امروز» نیست؛ بدهیِ دیروز دیدنی و گرفتنی است
// - تب «بدهی روزهای قبل» از `GET /visits/outstanding` — ریل همان ریل است،
//   چون `POST /payments` روی نوبتِ هر روزی کار می‌کند
// - «دریافتی دوره»: پول فروش/قسط دوره حالا ردیف دفتر دارد و در جمع روز می‌نشیند
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useCan } from "@/components/session-context"
import { usePaymentRequest } from "@/components/use-payment-request"
import { EmptyState, PageHeader, ProgressBar, Skeleton, StatusPill } from "@/components/design-bits"
import { formatRial } from "@/components/money"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import {
  formatJalaliDayLong,
  formatJalaliLong,
  formatTehranTime,
  fromIsoDateOnly,
  tehranIsoDate,
  toIsoDateOnly,
} from "@/lib/date"
import { toCsv } from "@/lib/csv"
import { toPersianDigits } from "@/lib/digits"
import { closeReconcileBuckets } from "@/lib/cash-daily-close"
import { cashDayReceivedTotal, depositHeldForTill } from "@/lib/cash-daily-panel"
import { displayDepositAmount } from "@/lib/deposit-display"
import { isWithinDeskCashWindow, prepaidForTill } from "@/lib/cash-day-window"
import { canCloseCashDay, cashDayCloseBlockers } from "@/lib/visit"
import type { DayPackagePayment, VisitRow, VisitsResponse } from "@/lib/visit-types"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"
import { Wallet } from "lucide-react"
import { CashCloseDialog } from "./cash-close-dialog"
import { CashDailyPanel, CashLegacyDayStrip } from "./cash-daily-panel"
import { CashDues } from "./cash-dues"
import { CashRail } from "./cash-rail"
import { CustomPaymentDialog } from "./custom-payment-dialog"
import { DepositDecisionDialog } from "./deposit-decision-dialog"
import { PaymentEditDialog, type PaymentPatch } from "./payment-edit-dialog"

/** فقط ویزیت‌های تمام‌شده به صندوق می‌آیند — کار نیمه‌تمام هنوز مبلغ قطعی ندارد */
const CASH_STATUSES = ["done"] as const

type Tab = "open" | "settled" | "debt"

export function CashView({
  canDiscount,
  canManageCash = canDiscount,
}: {
  /** Desk discount (LAZ-67 clinic type) — secretary + manager */
  canDiscount: boolean
  /** Custom payment / package edit / backfill — manager only */
  canManageCash?: boolean
}) {
  const canExport = useCan("management")
  const paymentRequest = usePaymentRequest()
  const [rows, setRows] = React.useState<VisitRow[]>([])
  /** همهٔ نوبت‌های روز برای جمع پیش‌پرداخت (ص0: فقط canceled کنار می‌رود) */
  const [dayAppts, setDayAppts] = React.useState<VisitRow[]>([])
  /** همهٔ وضعیت‌های روز برای گارد بستن (نوبت باز / تأییدنشده) — نه فقط `done` */
  const [dayGate, setDayGate] = React.useState<{ status: string; unconfirmed: number }[]>([])
  const [pkgPays, setPkgPays] = React.useState<DayPackagePayment[]>([])
  const [dayLedger, setDayLedger] = React.useState<VisitsResponse["dayLedger"]>({
    payments: 0,
    refunds: 0,
    recordPaid: 0,
  })
  const [debts, setDebts] = React.useState<VisitRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [editingPkg, setEditingPkg] = React.useState<DayPackagePayment | null>(null)
  const [depositDecisionRow, setDepositDecisionRow] = React.useState<VisitRow | null>(null)
  const [tab, setTab] = React.useState<Tab>("open")
  const [activeId, setActiveId] = React.useState<string | null>(null)
  /** امروز تهران — اول از کلاینت، بعد با `GET /cash/days.today` هم‌تراز می‌شود */
  const [today, setToday] = React.useState(() => tehranIsoDate(new Date()))
  const [day, setDay] = React.useState(today)
  /**
   * بستنِ صندوق (۲۰۲۶-۱۰-۰۵): `openDay` قدیمی‌ترین روزِ قبلیِ نبسته است. تا
   * بسته نشده، روزهای بعدش (از جمله امروز) باز نمی‌شوند.
   */
  const [cashDays, setCashDays] = React.useState<{
    today: string
    openDay: string | null
    closed: string[]
    dailyClose?: boolean
    lateEntry?: boolean
    secretaryAmountEdit?: boolean
    lateAfterClose?: Array<{
      day: string
      total: number
      byMethod: { pos: number; cash: number; transfer: number; cheque: number; credit: number }
    }>
  } | null>(null)
  const [closeDialogOpen, setCloseDialogOpen] = React.useState(false)
  /** شکست `GET /cash/days` اسکلت ابدی نباشد — با «تلاش دوباره» از همان صفحه */
  const [daysError, setDaysError] = React.useState<string | null>(null)
  /** شکست فهرست ویزیت ≠ «ویزیتی نیست»؛ بستن روز هم قفل می‌شود تا دادهٔ واقعی بیاید */
  const [visitsError, setVisitsError] = React.useState<string | null>(null)
  const [debtsError, setDebtsError] = React.useState<string | null>(null)
  const loadDays = React.useCallback(
    (jump: boolean) =>
      apiFetch<{
        today: string
        openDay: string | null
        closed: string[]
        dailyClose?: boolean
        lateEntry?: boolean
        secretaryAmountEdit?: boolean
        lateAfterClose?: Array<{
          day: string
          total: number
          byMethod: { pos: number; cash: number; transfer: number; cheque: number; credit: number }
        }>
      }>("/api/v1/cash/days")
        .then((r) => {
          setCashDays(r)
          setToday(r.today)
          setDaysError(null)
          if (jump && r.openDay) {
            setDay(r.openDay)
            setActiveId(null)
          }
          return r
        })
        .catch((e: Error) => {
          toast.error(e.message)
          setDaysError(e.message)
          return null
        }),
    [],
  )
  React.useEffect(() => {
    void loadDays(true)
  }, [loadDays])
  const openDay = cashDays?.openDay ?? null
  const gated = openDay !== null && day > openDay
  const dayClosed = cashDays?.closed.includes(day) ?? false
  // منشی: امروز، روزِ بازِ قبلی، یا هر روز داخل پنجرهٔ ۷روزه؛ مدیر: روزِ صفحه
  const cashDay =
    day < today && (canManageCash || day === openDay || isWithinDeskCashWindow(day, today))
      ? day
      : today
  /** LAZ-197: secretary amount edit — today's open day only, flag ON, not manager */
  const canSecretaryEditAmount =
    !canManageCash &&
    Boolean(cashDays?.secretaryAmountEdit) &&
    day === today &&
    !dayClosed &&
    !gated

  const load = React.useCallback(() => {
    apiFetch<VisitsResponse>(`/api/v1/visits?day=${day}`)
      .then((r) => {
        setDayAppts(r.rows)
        setRows(r.rows.filter((x) => (CASH_STATUSES as readonly string[]).includes(x.status)))
        setDayGate(r.rows.map((x) => ({ status: x.status, unconfirmed: x.totals.unconfirmed })))
        setPkgPays(r.packagePayments ?? [])
        setDayLedger(r.dayLedger ?? { payments: 0, refunds: 0, recordPaid: 0 })
        setVisitsError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setVisitsError(e.message)
        setRows([])
        setDayAppts([])
        setDayGate([])
        setPkgPays([])
        setDayLedger({ payments: 0, refunds: 0, recordPaid: 0 })
      })
      .finally(() => setLoading(false))
    // بدهی روزهای قبل به روزِ انتخابی وابسته نیست؛ هر بار تازه می‌شود تا پرداختِ
    // ثبت‌شده همان لحظه از فهرست بیفتد
    apiFetch<{ rows: VisitRow[] }>("/api/v1/visits/outstanding")
      .then((r) => {
        setDebts(r.rows)
        setDebtsError(null)
      })
      .catch((e: Error) => {
        setDebts([])
        setDebtsError(e.message)
      })
  }, [day])

  React.useEffect(load, [load])

  const open = rows.filter((r) => !r.totals.settled)
  const settled = rows.filter((r) => r.totals.settled)
  const closeBlockers = cashDayCloseBlockers(dayGate)
  const cashCloseable = canCloseCashDay(dayGate)
  const list = tab === "open" ? open : tab === "settled" ? settled : debts
  // ردیف فعال باید **در همین فهرست** باشد: با `?? open[0]` کاربرِ تبِ
  // «تسویه‌شده» هیچ ردیف برجسته‌ای نمی‌دید ولی ریل پول را روی اولین
  // تسویه‌نشدهٔ نامرئی ثبت می‌کرد
  const active = list.find((r) => r.id === activeId) ?? (tab === "open" ? (open[0] ?? null) : null)

  // قسطِ دوره با چک یا نسیه هم پولِ کشو نیست — همان قاعدهٔ `dayLedger.deferred`
  const isDeferred = (m: string) => m === "cheque" || m === "credit"
  const signed = (p: DayPackagePayment) => (p.kind === "refund" ? -p.amount : p.amount)
  const pkgReceived = pkgPays.filter((p) => !isDeferred(p.method)).reduce((sum, p) => sum + signed(p), 0)
  const deferred =
    (dayLedger.deferred ?? 0) +
    pkgPays.filter((p) => isDeferred(p.method)).reduce((sum, p) => sum + signed(p), 0)
  // «دریافتی این روز» دفتری است (v1.30). After ص1 cutover the server sends
  // ledger-backed `received` and the UI must not re-add prepaid/record/package.
  const cutover = Boolean(dayLedger.cutover)
  const prepaid = cutover
    ? 0
    : prepaidForTill(
        dayAppts.map((r) => ({
          status: r.status,
          prepaidAmount: r.prepaidAmount,
          hasDepositPayment: r.payments.some(
            (p) =>
              p.kind === "payment" &&
              typeof p.reference === "string" &&
              p.reference.startsWith("deposit:") &&
              !p.reference.startsWith("deposit_refund:"),
          ),
        })),
      )
  const depositHeld =
    typeof dayLedger.depositHeld === "number"
      ? dayLedger.depositHeld
      : depositHeldForTill(
          dayAppts.map((r) => ({
            depositPhase: r.depositPhase,
            prepaidAmount: r.prepaidAmount,
            depositAmount: r.depositAmount,
          })),
        )
  const received = cashDayReceivedTotal({
    cutover,
    payments: dayLedger.payments,
    refunds: dayLedger.refunds,
    recordPaid: dayLedger.recordPaid,
    prepaid,
    pkgReceived,
    ledgerReceived: Number(dayLedger.received ?? 0),
    depositHeld,
  })
  const dailyPanel = dayLedger.dailyPanel !== false
  /** وصول بدهی روزهای قبل (۲۰۲۶-۰۹-۳۰) — داخل «دریافتی این روز» هست، جدا هم دیده می‌شود */
  const olderVisits = dayLedger.olderVisits ?? 0
  const outstanding = open.reduce((sum, r) => sum + r.totals.remaining, 0)
  const discounts = rows.reduce((sum, r) => sum + r.totals.discount, 0)
  /** ص2: بیعانه‌های غیبت در انتظار تصمیم مدیر */
  const pendingDeposits = canManageCash
    ? dayAppts.filter((r) => r.status === "no_show" && r.depositPhase === "pending_no_show")
    : []

  async function record(input: {
    kind: "payment" | "discount" | "refund"
    method: string | null
    amount: number
    /** فقط چک و نسیه (۲۰۲۶-۰۸-۱۷) — بقیهٔ روش‌ها اصلاً نمی‌فرستندشان */
    dueDate?: string | null
    reference?: string | null
    cashDay?: string
    lateReason?: string
  }) {
    if (!active) return false
    const targetDay = input.cashDay ?? cashDay
    let lateReason = input.lateReason
    if (targetDay < today && !(lateReason ?? "").trim()) {
      const why = window.prompt("دلیل ثبت برای روز گذشته چیست؟")
      if (!(why ?? "").trim()) {
        toast.error("دلیل ثبت دیرهنگام الزامی است")
        return false
      }
      lateReason = why!.trim()
    }
    const withDay = { ...input, cashDay: targetDay, ...(lateReason ? { lateReason } : {}) }
    setBusy(true)
    try {
      // خدمتِ بی‌نوبت هنوز نوبتی ندارد؛ سرور با اولین ردیف برایش می‌سازد
      const target = active.walkInRecordId
        ? { serviceRecordId: active.walkInRecordId }
        : { appointmentId: active.id }
      await paymentRequest("/api/v1/payments", { ...target, ...withDay })
      load()
      toast.success(
        input.kind === "discount"
          ? "تخفیف ثبت شد"
          : input.kind === "refund"
            ? "استرداد ثبت شد"
            : "پرداخت ثبت شد",
      )
      return true
    } catch (e) {
      toast.error((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  /** کارِ مدیر روی ردیف‌های موجود (۲۰۲۶-۱۰-۱۰) — بعدش صفحه تازه می‌شود */
  async function mutate(run: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await run()
      load()
      toast.success(done)
      return true
    } catch (e) {
      toast.error((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  /** ویرایش/حذف دریافتیِ دوره (فقط مدیر) — خطا به دیالوگ برمی‌گردد تا همان‌جا دیده شود */
  async function mutatePkg(p: DayPackagePayment, patch: PaymentPatch | null) {
    setBusy(true)
    try {
      await apiFetch(`/api/v1/patient-packages/${p.patientPackageId}/payments/${p.id}`, {
        method: patch ? "PATCH" : "DELETE",
        ...(patch ? { body: patch } : {}),
      })
      load()
      toast.success(patch ? "ردیف دوره ویرایش شد" : "ردیف دوره حذف شد")
      return true
    } finally {
      setBusy(false)
    }
  }

  /**
   * خروجی CSV از همان چیزی که روی صفحه است (v1.33) — نه مسیر تازه: مسیرهای
   * `reports/*` با توکن گارد شده‌اند (`scope=reports_ro`) و از نشستِ مرورگر
   * `401` می‌دهند. داده‌ی این تب از قبل در حافظه است، پس ساختنش سمت کلاینت
   * ارزان‌تر از یک مسیر تازه با گاردِ نقشِ تازه است.
   *
   * `BOM` لازم است وگرنه اکسل فارسی را mojibake باز می‌کند — همان قاعدهٔ
   * `csvResponse` سمت سرور.
   */
  function exportCsv() {
    if (!canExport) return
    const body = list.map((r) => [
      r.patient?.code ?? "",
      r.patient?.name ?? "محدود",
      r.patient?.phone ?? "",
      r.service.name,
      r.provider?.name ?? "",
      formatTehranTime(r.startsAt),
      r.totals.total,
      r.totals.discount,
      r.totals.paid,
      r.totals.remaining,
      r.totals.settled ? "پرداخت شد" : "باز",
    ])
    const csv = toCsv([
      ["کد", "نام", "تلفن", "خدمت", "ارائه‌دهنده", "ساعت", "مبلغ", "تخفیف", "پرداختی", "باقی", "وضعیت"],
      ...body,
    ])
    const url = URL.createObjectURL(
      new Blob([String.fromCharCode(0xfeff) + csv], { type: "text/csv;charset=utf-8" }),
    )
    const a = document.createElement("a")
    a.href = url
    a.download = `cash-${day}-${tab}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const redesignClose = Boolean(cashDays?.dailyClose ?? dayLedger.dailyClose)

  const reconcilePreview = closeReconcileBuckets({
    byMethod: dayLedger.byMethod ?? { pos: 0, cash: 0, transfer: 0, cheque: 0, credit: 0 },
    recordPaid: cutover ? 0 : dayLedger.recordPaid,
    prepaid: cutover ? 0 : prepaid,
  })

  async function closeDay() {
    if (redesignClose) {
      setCloseDialogOpen(true)
      return
    }
    const warn =
      outstanding > 0 ? `
${formatRial(outstanding)} پرداخت‌نشده به «بدهی‌ها» می‌رود.` : ""
    if (!window.confirm(`صندوق روز ${formatJalaliDayLong(day)} بسته شود؟${warn}`)) return
    await submitClose({ day })
  }

  async function submitClose(body: {
    day: string
    posEntered?: number
    transferEntered?: number
    varianceReason?: string | null
    lateAfterCloseNote?: string | null
  }) {
    setBusy(true)
    try {
      await apiFetch("/api/v1/cash/days", { method: "POST", body })
      toast.success("صندوق روز بسته شد")
      setCloseDialogOpen(false)
      const next = await loadDays(false)
      setDay(next?.openDay ?? today)
      setActiveId(null)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function reopenDay() {
    if (!window.confirm("صندوق این روز دوباره باز شود؟")) return
    const why = window.prompt("دلیل بازکردن صندوق این روز چیست؟")
    if (!(why ?? "").trim()) {
      toast.error("دلیل بازکردن الزامی است")
      return
    }
    setBusy(true)
    try {
      await apiFetch(
        `/api/v1/cash/days?day=${encodeURIComponent(day)}&reason=${encodeURIComponent(why!.trim())}`,
        { method: "DELETE" },
      )
      toast.success("صندوق روز باز شد")
      await loadDays(false)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** جابه‌جایی روز — ظهر UTC تا لبهٔ ساعت زمستانی/تابستانی روز را نلغزاند */
  function shiftDay(delta: number) {
    const next = new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000)
    setDay(next.toISOString().slice(0, 10))
    setActiveId(null)
  }

  if (daysError && !cashDays) {
    return (
      <div className="flex flex-col items-center gap-3 px-[26px] py-16 text-center">
        <p className="text-[13.5px] font-medium">وضعیت صندوق بارگذاری نشد</p>
        <p className="max-w-md text-[12px] text-muted-foreground">{daysError}</p>
        <button
          type="button"
          onClick={() => {
            setDaysError(null)
            void loadDays(true)
          }}
          className="h-[38px] rounded-[10px] border border-primary px-4 text-[12.5px] font-medium text-accent-foreground transition-colors hover:bg-accent"
        >
          تلاش دوباره
        </button>
      </div>
    )
  }

  if (loading || !cashDays) return <Skeleton className="m-7 h-72" />

  return (
    // ریل ستون تمام‌قدِ چسبیده به لبه است (طرح)، پس صفحه ردیف است نه ستون؛
    // روی موبایل ریل زیر فهرست می‌نشیند
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="flex min-w-0 flex-1 flex-col md:overflow-y-auto">
        <PageHeader
          eyebrow={formatJalaliDayLong(day)}
          title={day === today ? "صندوق امروز" : openDay && day === openDay ? "صندوق روز باز" : "صندوق روز"}
        >
          <div className="flex flex-wrap items-center gap-2">
            {/* ناوبری روز (v1.30): فلش‌ها، «امروز»، و پرش با تقویم */}
            <div className="no-print flex items-center gap-1">
              <button
                type="button"
                onClick={() => shiftDay(1)}
                // منشی روزی ده‌ها بار همین دو فلش را می‌زند؛ ۳۰ پیکسل کف لمسی نیست
                className="flex size-[30px] items-center justify-center rounded-[9px] bg-muted text-[15px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:size-[44px] max-md:text-[18px]"
                aria-label="روز بعد"
              >
                ‹
              </button>
              {day !== today && (
                <button
                  type="button"
                  onClick={() => {
                    setDay(today)
                    setActiveId(null)
                  }}
                  className="h-[30px] rounded-[9px] bg-muted px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:h-[44px]"
                >
                  امروز
                </button>
              )}
              <button
                type="button"
                onClick={() => shiftDay(-1)}
                // منشی روزی ده‌ها بار همین دو فلش را می‌زند؛ ۳۰ پیکسل کف لمسی نیست
                className="flex size-[30px] items-center justify-center rounded-[9px] bg-muted text-[15px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:size-[44px] max-md:text-[18px]"
                aria-label="روز قبل"
              >
                ›
              </button>
            </div>
            <div className="no-print w-[150px]">
              <JalaliDatePicker
                id="cash-day"
                value={fromIsoDateOnly(day)}
                onChange={(d) => {
                  if (!d) return
                  setDay(toIsoDateOnly(d))
                  setActiveId(null)
                }}
              />
            </div>
            {/* پرداختِ بی‌نوبت (۲۰۲۶-۱۰-۱۰) — فقط مدیر؛ سرور هم `403` می‌دهد */}
            {canManageCash && <CustomPaymentDialog day={cashDay} onSaved={load} />}
            {canManageCash && pendingDeposits.length > 0 && (
              <div className="no-print flex flex-wrap items-center gap-1.5">
                {pendingDeposits.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setDepositDecisionRow(r)}
                    className="h-[30px] rounded-[9px] bg-status-booked-bg px-3 text-[12px] text-status-booked-fg transition-colors hover:opacity-90 max-md:h-[44px]"
                  >
                    بیعانهٔ غیبت · {r.patient?.name ?? "مراجع"} ·{" "}
                    {formatRial(displayDepositAmount(r))}
                  </button>
                ))}
              </div>
            )}
            {/* گارد بستن (مالک ۲۰۲۶-۱۱-۲۰): نوبت باز / تأییدنشده مانع‌اند؛
                ماندهٔ پرداخت‌نشده عمداً نه (به بدهی می‌رود، v1.91). */}
            <span
              className={`rounded-full px-3 py-1 text-[12px] ${
                !cashCloseable
                  ? "bg-status-booked-bg text-status-booked-fg"
                  : rows.length === 0
                    ? "bg-muted text-muted-foreground"
                    : "bg-status-done/12 text-status-done-fg"
              }`}
            >
              {!cashCloseable
                ? closeBlockers.open > 0
                  ? `${toPersianDigits(String(closeBlockers.open))} نوبت باز مانده`
                  : "خدمت تأییدنشده مانده"
                : rows.length === 0
                  ? "ویزیتی برای این روز نیست"
                  : open.length > 0
                    ? "قابل بستن — مانده به بدهی می‌رود"
                    : "روز قابل بستن است"}
            </span>
            {dayClosed ? (
              <>
                <StatusPill tone="green">صندوق این روز بسته شده</StatusPill>
                <button
                  type="button"
                  onClick={reopenDay}
                  disabled={busy}
                  className="no-print h-[30px] rounded-[9px] bg-muted px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:h-[44px] disabled:opacity-40"
                >
                  بازکردن صندوق
                </button>
              </>
            ) : (
              !gated &&
              day <= today && (
                <button
                  type="button"
                  onClick={closeDay}
                  disabled={busy || !!visitsError || !cashCloseable}
                  title={
                    visitsError
                      ? "اول فهرست ویزیت‌ها را دوباره بخوانید"
                      : closeBlockers.open > 0
                        ? "نوبت باز مانده"
                        : closeBlockers.unconfirmed > 0
                          ? "خدمت تأییدنشده مانده"
                          : undefined
                  }
                  className="no-print h-[30px] rounded-[9px] bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 max-md:h-[44px] max-md:px-4 disabled:opacity-40"
                >
                  بستن صندوق این روز
                </button>
              )
            )}
            {/* چاپ و خروجی (v1.33) — استایل چاپ در `globals.css`؛ `no-print`
                خودِ این دکمه‌ها را از برگه بیرون می‌گذارد */}
            <button
              type="button"
              onClick={() => window.print()}
              className="no-print h-[30px] rounded-[9px] bg-muted px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:h-[44px] max-md:px-4"
            >
              چاپ
            </button>
            {canExport && <button
              type="button"
              onClick={exportCsv}
              disabled={list.length === 0}
              className="no-print h-[30px] rounded-[9px] bg-muted px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:h-[44px] max-md:px-4 disabled:opacity-40"
            >
              خروجی CSV
            </button>}
          </div>
        </PageHeader>

        {gated ? (
          <div className="px-[26px] py-6">
            <EmptyState
              icon={Wallet}
              action={{
                label: "رفتن به صندوق باز",
                onClick: () => {
                  setDay(openDay!)
                  setActiveId(null)
                },
              }}
            >
              صندوق روز {formatJalaliDayLong(openDay)} هنوز بسته نشده است. تا آن روز بسته نشود صندوق
              روزهای بعد باز نمی‌شود.
            </EmptyState>
          </div>
        ) : (
        <div className="flex flex-col gap-4 px-[26px] py-6">
          {/* سه تب در ۳۵۰ پیکسل جا نمی‌شوند و از لبهٔ چپ بریده می‌شدند؛
              اسکرول افقی با محو لبه، به‌جای بریدنِ بی‌نشانه */}
          <div className="-mx-[26px] inline-flex w-fit gap-1 overflow-x-auto rounded-xl bg-muted p-1 max-md:mx-0 max-md:w-full max-md:[mask-image:linear-gradient(to_left,transparent_0,black_14px,black_calc(100%-14px),transparent_100%)] md:mx-0">
            {(
              [
                ["open", `منتظر پرداخت · ${toPersianDigits(String(open.length))}`],
                ["settled", `پرداخت‌شده · ${toPersianDigits(String(settled.length))}`],
                ["debt", `بدهی‌ها و بی‌نوبت · ${toPersianDigits(String(debts.length))}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTab(key)
                  setActiveId(null)
                }}
                aria-pressed={tab === key}
                className={`rounded-[9px] px-3.5 py-[7px] text-[12px] transition-colors max-md:min-h-[44px] max-md:shrink-0 ${
                  tab === key
                    ? "bg-card font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {(tab === "debt" ? debtsError : visitsError) ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center"
            >
              <p className="text-[13.5px] font-medium">
                {tab === "debt" ? "فهرست بدهی بارگذاری نشد" : "فهرست ویزیت‌های صندوق بارگذاری نشد"}
              </p>
              <p className="max-w-md px-4 text-[12px] text-muted-foreground">
                {tab === "debt" ? debtsError : visitsError}
              </p>
              <button
                type="button"
                onClick={() => {
                  setLoading(true)
                  load()
                }}
                className="h-[38px] rounded-[10px] border border-primary px-4 text-[12.5px] font-medium text-accent-foreground transition-colors hover:bg-accent"
              >
                تلاش دوباره
              </button>
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              icon={Wallet}
              action={
                tab === "open" && rows.length === 0 && day !== today
                  ? { label: "رفتن به امروز", href: "/flow" }
                  : undefined
              }
            >
              {tab === "open"
                ? // «همه پرداخت شده‌اند» روی روزی که هیچ ویزیتی نداشته دروغ است
                  rows.length === 0
                  ? closeBlockers.open > 0
                    ? `${toPersianDigits(String(closeBlockers.open))} نوبت باز مانده و هنوز ویزیتی ثبت نشده است`
                    : "ویزیتی برای این روز ثبت نشده است"
                  : "همهٔ ویزیت‌های این روز پرداخت شده‌اند"
                : tab === "settled"
                  ? "هنوز پرداختی ثبت نشده است"
                  : "بدهی مانده‌ای از روزهای قبل نیست"}
            </EmptyState>
          ) : (
            <ul className="flex flex-col gap-3">
              {list.map((row) => (
                <li key={row.id}>
                  <CashRow
                    row={row}
                    withDate={tab === "debt"}
                    selected={active?.id === row.id}
                    onSelect={() => setActiveId(row.id)}
                  />
                </li>
              ))}
            </ul>
          )}

          {/* دریافتی‌های دورهٔ همین روز (v1.30) — به نوبتی نمی‌چسبند ولی پول
              واقعی صندوق‌اند و جمعشان در «دریافتی» می‌نشیند */}
          {pkgPays.length > 0 && (
            <section className="rounded-2xl border bg-card">
              <div className="px-[18px] py-3 text-[13px] font-medium">دریافتی دوره‌ها</div>
              <ul className="flex flex-col gap-2 px-[18px] pb-4">
                {pkgPays.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-[12px] bg-muted px-[13px] py-[10px]"
                  >
                    <span className="min-w-0 flex-1 truncate text-[12.5px]">
                      {p.patientName}
                      <span className="text-muted-foreground">
                        {" "}
                        · {p.packageName ?? "دوره"} · {PAYMENT_METHOD_LABEL[p.method]}
                      </span>
                    </span>
                    <span dir="ltr" className="flex-none text-[11px] text-muted-foreground tabular-nums">
                      {toPersianDigits(formatTehranTime(p.createdAt))}
                    </span>
                    <span className="flex-none text-[12.5px] font-medium tabular-nums">
                      {p.kind === "refund" ? `استرداد −${formatRial(p.amount)}` : formatRial(p.amount)}
                    </span>
                    {canManageCash && (
                      <button
                        type="button"
                        onClick={() => setEditingPkg(p)}
                        aria-label={`ویرایش یا حذف دریافتی دوره ${formatRial(p.amount)}`}
                        className="h-8 flex-none rounded-[8px] border bg-card px-3 text-[12px] text-accent-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        ویرایش / حذف
                      </button>
                    )}
                    {!canManageCash && canSecretaryEditAmount && (p.kind ?? "payment") === "payment" && (
                      <button
                        type="button"
                        onClick={() => setEditingPkg(p)}
                        aria-label={`ویرایش مبلغ دریافتی دوره ${formatRial(p.amount)}`}
                        className="h-8 flex-none rounded-[8px] border bg-card px-3 text-[12px] text-accent-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        ویرایش مبلغ
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {dailyPanel ? (
            <CashDailyPanel
              received={received}
              olderVisits={olderVisits}
              pkgReceived={pkgReceived}
              deferred={deferred}
              byMethod={dayLedger.byMethod ?? {}}
              outstanding={outstanding}
              discounts={discounts}
              depositHeld={depositHeld}
            />
          ) : (
            <CashLegacyDayStrip
              received={received}
              olderVisits={olderVisits}
              pkgReceived={pkgReceived}
              deferred={deferred}
              byMethod={dayLedger.byMethod ?? {}}
              outstanding={outstanding}
              discounts={discounts}
            />
          )}
        </div>
        )}
        <div className="px-[26px] pb-6">
          <CashDues />
        </div>
      </div>

      {/* `key` روی شناسهٔ ردیف: بدون آن مبلغِ تایپ‌شده برای بیمار قبلی می‌ماند و
          «ثبت پرداخت» آن را روی بیمار تازه می‌نشاند */}
      {editingPkg && (
        <PaymentEditDialog
          key={editingPkg.id}
          pkg
          payment={{ ...editingPkg, kind: editingPkg.kind ?? "payment" }}
          busy={busy}
          allowDelete={canManageCash}
          allowCashDay={canManageCash}
          onClose={() => setEditingPkg(null)}
          onSave={(patch) => mutatePkg(editingPkg, patch)}
          onDelete={() => mutatePkg(editingPkg, null)}
        />
      )}
      {!gated && <CashRail
        key={`${active?.id ?? "none"}-${cashDay}-${dayLedger.moduleConnect ? "on" : "off"}`}
        row={active}
        listEmpty={list.length === 0}
        busy={busy}
        canDiscount={canDiscount}
        canBackfill={canManageCash}
        canPickPaymentDate={Boolean(cashDays.lateEntry) && !canManageCash}
        canSecretaryEditAmount={canSecretaryEditAmount}
        cashDay={cashDay}
        moduleConnect={Boolean(dayLedger.moduleConnect)}
        onSubmit={(input) => record(input)}
        onEditPayment={(id, patch) =>
          mutate(() => apiFetch(`/api/v1/payments/${id}`, { method: "PATCH", body: patch }), "ردیف صندوق ویرایش شد")
        }
        onDeletePayment={(id) => mutate(() => apiFetch(`/api/v1/payments/${id}`, { method: "DELETE" }), "ردیف صندوق حذف شد")}
        onMoveVisit={(d, movePayments) => {
          if (!active) return Promise.resolve(false)
          // همان ساعت در روزِ تازه — اختلافِ دو روز به میلی‌ثانیه
          const shift = Date.parse(`${d}T12:00:00Z`) - Date.parse(`${tehranIsoDate(new Date(active.startsAt))}T12:00:00Z`)
          return mutate(
            () =>
              apiFetch(`/api/v1/appointments/${active.id}`, {
                method: "PATCH",
                body: {
                  startsAt: new Date(Date.parse(active.startsAt) + shift).toISOString(),
                  endsAt: new Date(Date.parse(active.endsAt) + shift).toISOString(),
                  movePayments,
                },
              }),
            "تاریخ نوبت عوض شد",
          )
        }}
      />}
      <DepositDecisionDialog
        row={depositDecisionRow}
        open={depositDecisionRow !== null}
        onOpenChange={(next) => {
          if (!next) setDepositDecisionRow(null)
        }}
        onDone={load}
      />
      <CashCloseDialog
        open={closeDialogOpen}
        dayLabel={formatJalaliDayLong(day)}
        posExpected={reconcilePreview.posExpected}
        transferExpected={reconcilePreview.transferExpected}
        unassigned={reconcilePreview.unassigned}
        lateAfterClose={cashDays.lateAfterClose ?? []}
        busy={busy}
        onCancel={() => setCloseDialogOpen(false)}
        onConfirm={({ posEntered, transferEntered, varianceReason, lateAfterCloseNote }) => {
          void submitClose({ day, posEntered, transferEntered, varianceReason, lateAfterCloseNote })
        }}
      />
    </div>
  )
}

/**
 * ردیف صف تسویه (طرح `8b`): آواتار ۳۸، نام و زیرنویس، بلوک باقی‌مانده، و نوار
 * پیشرفت ۹۶ پیکسلی — همه در **یک خط**، نه روی هم.
 */
function CashRow({
  row,
  selected,
  withDate,
  onSelect,
}: {
  row: VisitRow
  selected: boolean
  /** تب «بدهی روزهای قبل»: تاریخ ویزیت جای ساعت پایان می‌نشیند */
  withDate?: boolean
  onSelect: () => void
}) {
  // پرداختِ بیشتر از مبلغ ممکن است؛ بدون سقف، برچسب «۱۲۰٪ پرداخت‌شده» می‌شد در
  // حالی که خود نوار در `ProgressBar` کلمپ است. کفِ صفر هم برای استردادِ v1.30
  const ratio = Math.min(1, Math.max(0, row.totals.total > 0 ? row.totals.paid / row.totals.total : 1))
  const name = row.patient?.name ?? "رزرو"
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex w-full flex-wrap items-center gap-[18px] rounded-2xl border bg-card px-[18px] py-4 text-start transition-colors ${
        selected ? "border-primary" : "hover:bg-surface-hover"
      }`}
    >
      <span
        className={`flex size-[38px] flex-none items-center justify-center rounded-full text-[13px] font-medium ${
          selected ? "bg-accent text-accent-foreground" : "bg-muted text-secondary-foreground"
        }`}
      >
        {name.slice(0, 1)}
      </span>

      {/* `basis-32` تا روی موبایل نام صفر نشود و به‌جایش نوار پیشرفت پایین برود */}
      <span className="min-w-0 flex-1 basis-32">
        <span className="block truncate text-[14.5px] font-medium">{name}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">
          {row.service.name}
          {row.provider ? ` · ${row.provider.name}` : ""} ·{" "}
          {withDate ? (
            formatJalaliLong(row.startsAt)
          ) : (
            <>
              پایان{" "}
              <span dir="ltr" className="tabular-nums">
                {toPersianDigits(formatTehranTime(row.endsAt))}
              </span>
            </>
          )}
        </span>
      </span>

      <span className="flex-none">
        {row.totals.settled ? (
          <StatusPill tone="green">پرداخت شد</StatusPill>
        ) : row.totals.remaining === 0 ? (
          // `settled` هم پول می‌خواهد هم تأیید (`visitTotals`). بدون این شاخه،
          // ویزیتی که پولش کامل گرفته شده ولی خدمتش تأیید نشده با
          // «باقی‌مانده ۰ ریال · ۱۰۰٪ پرداخت‌شده» در صفِ «منتظر تسویه» می‌ماند و
          // منشی هیچ سرنخی ندارد چرا نمی‌رود و چرا روز بسته نمی‌شود
          <StatusPill tone="amber">منتظر تأیید خدمت</StatusPill>
        ) : (
          <>
            <span className="block text-[11px] text-muted-foreground">باقی‌مانده</span>
            <span className="block text-[18px] font-semibold text-status-booked-fg tabular-nums">
              {formatRial(row.totals.remaining)}
            </span>
          </>
        )}
      </span>

      <span className="w-24 flex-none">
        <ProgressBar ratio={ratio} />
        <span className="mt-1 block text-[10.5px] text-muted-foreground tabular-nums">
          {toPersianDigits(String(Math.round(ratio * 100)))}٪ پرداخت‌شده
        </span>
      </span>
    </button>
  )
}
