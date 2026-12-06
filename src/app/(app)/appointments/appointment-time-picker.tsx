"use client"

// ستون «انتخاب زمان» — بازسازی مو‌به‌مو از کارت `3b` طرح.
//
// اندازه‌ها و رنگ‌ها مستقیم از خودِ کارت `3b` آمده‌اند؛ هرجا توکن هم‌ارز داشتیم
// توکن نشسته تا تم تیره هم درست بماند. تنها واگرایی عمدی: طرح ساعت‌ها را با
// قلم `monospace` و ارقام لاتین می‌نویسد، ولی `README §1 #3` می‌گوید هیچ
// `monospace`ای نباشد و `§5` می‌گوید ارقام فارسی — پس `Vazirmatn` و فارسی.
import * as React from "react"
import { MoreHorizontal } from "lucide-react"
import { visitHref } from "@/lib/visit"
import Link from "next/link"
import { useCan } from "@/components/session-context"
import { formatAmount, formatRial } from "@/components/money"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

import type { AppointmentStatus } from "@/lib/appointment"
import { formatJalaliDay } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import type { ShiftDef } from "@/lib/shifts"
import { STATUS_LABEL } from "./appointment-bits"
import { BOOKED_ROW_MENU_BTN_CLASS, bookedRowMetaChipLabel } from "./booked-row-layout"

export type BookedSlot = {
  /** `null` یعنی این ردیف خارج از دسترسِ کاربر است — نه نام دارد نه اقدام */
  id: string | null
  startsAt: string
  endsAt: string
  providerId: string | null
  providerName: string | null
  /** `null` با همان قاعدهٔ `patientName` — ردیف خارج از دسترس لینک نمی‌گیرد */
  patientId: string | null
  patientName: string | null
  serviceName: string | null
  status: AppointmentStatus
  /** علت لغو/غیبت (v1.32) — فقط روی ردیف کم‌رنگ نشان داده می‌شود */
  cancelReason?: string | null
  /** Open deposit hold amount (wallet custom or legacy prepaid) */
  depositAmount?: number | null
}

export type ShiftAvailability = ShiftDef & {
  count: number
  load: "quiet" | "normal" | "busy"
  reference: number
  providers: string[]
  booked: BookedSlot[]
}

export type DayAvailability = { date: string; closed: boolean; shifts: ShiftAvailability[] }
export type Availability = { week: string; shifts: ShiftDef[]; days: DayAvailability[] }
export type Slot = { time: string; rows: BookedSlot[]; taken: boolean }

const WEEKDAY = ["شنبه", "یک‌شنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنج‌شنبه", "جمعه"]

/** برچسب و رنگ نوار وضعیت، دقیقاً مطابق جدول `Status` طرح */
const STATUS = {
  booked: { bar: "bg-status-booked", pill: "bg-status-booked-bg text-status-booked-fg" },
  confirmed: { bar: "bg-status-confirmed", pill: "bg-status-confirmed/12 text-status-confirmed-fg" },
  done: { bar: "bg-status-done", pill: "bg-status-done/12 text-status-done-fg" },
  no_show: { bar: "bg-status-noshow", pill: "bg-status-noshow/12 text-status-noshow-fg" },
  canceled: { bar: "bg-status-canceled", pill: "bg-surface-sunken text-status-canceled-fg" },
  arrived: { bar: "bg-primary", pill: "bg-primary/12 text-accent-foreground" },
  in_visit: { bar: "bg-primary", pill: "bg-primary/12 text-accent-foreground" },
  // Ops «منقضی» — muted like canceled, distinct from no_show (LAZ-68)
  expired: { bar: "bg-status-canceled", pill: "bg-surface-sunken text-muted-foreground" },
} as const satisfies Record<AppointmentStatus, { bar: string; pill: string }>

/** ردیف کم‌رنگ: لغو و غیبت و منقضی در طرح با `opacity` کم می‌آیند */
const DIMMED: AppointmentStatus[] = ["canceled", "no_show", "expired"]

const jalali = (isoDate: string, pattern: string) => formatJalaliDay(isoDate, pattern)

/**
 * نوار هفت‌کارتی روز — شبکهٔ هفت‌ستونهٔ بالای صفحه.
 * روز تعطیل کارتِ خط‌چینِ هاشورخورده با برچسب «تعطیل» است، نه ستون غایب.
 */
export function DayStrip({
  days,
  active,
  today,
  onPick,
}: {
  days: DayAvailability[]
  active: string | null
  /** روزِ امروز به وقت تهران — نشانِ کوچکی می‌گیرد تا منشی جای خودش را گم نکند */
  today?: string
  onPick: (day: DayAvailability) => void
}) {
  return (
    // در موبایل هفت کارت در ۳۷۵ پیکسل له می‌شوند، پس نوار افقی اسکرول می‌خورد
    <div className="grid min-w-[34rem] grid-cols-7 gap-2">
      {days.map((day, i) => {
        const count = day.shifts.reduce((n, s) => n + s.count, 0)
        if (day.closed) {
          return (
            <div
              key={day.date}
              className="hatch-closed rounded-xl border border-dashed border-input px-2 py-3 text-center text-status-canceled"
            >
              <div className="text-[11px]">{WEEKDAY[i]}</div>
              <div className="mt-[5px] text-[18px] font-semibold tabular-nums">
                {toPersianDigits(jalali(day.date, "d"))}
              </div>
              <div className="mt-1.5 text-[10.5px]">تعطیل</div>
            </div>
          )
        }
        const selected = day.date === active
        return (
          <button
            key={day.date}
            type="button"
            data-day-today={day.date === today ? "1" : undefined}
            onClick={() => onPick(day)}
            aria-pressed={selected}
            className={`rounded-xl px-2 py-3 text-center transition-colors ${
              selected
                ? "border-[1.5px] border-primary bg-primary/8 text-accent-foreground"
                : "border border-input bg-card hover:border-primary"
            }`}
          >
            <div
              className={`flex items-center justify-center gap-1.5 text-[11px] ${
                selected ? "font-medium" : "text-muted-foreground"
              }`}
            >
              {day.date === today && (
                <span className="size-[5px] rounded-full bg-primary" aria-label="امروز" />
              )}
              {WEEKDAY[i]}
            </div>
            <div className="mt-[5px] text-[18px] font-semibold tabular-nums">
              {toPersianDigits(jalali(day.date, "d"))}
            </div>
            <div className={`mt-1.5 text-[10.5px] tabular-nums ${selected ? "" : "text-muted-foreground"}`}>
              {toPersianDigits(String(count))} نوبت
            </div>
          </button>
        )
      })}
    </div>
  )
}

const LOAD_LABEL = { quiet: "خلوت", normal: "شلوغی متوسط", busy: "شلوغ‌ترین شیفت روز" } as const

/** سربرگ کارت شیفت: نام و ساعت، نام شیفت‌کاران، نقطه و شمار نوبت و سطح شلوغی */
export function ShiftCardHeader({ shift }: { shift: ShiftAvailability }) {
  return (
    <div className="border-b border-muted px-[18px] py-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-medium">شیفت {shift.label}</span>
        <span dir="ltr" className="text-[11.5px] text-muted-foreground tabular-nums">
          {toPersianDigits(`${shift.from}–${shift.to}`)}
        </span>
      </div>
      <div className="mt-2 truncate text-[11.5px] text-secondary-foreground">
        {shift.providers.length ? shift.providers.join(" · ") : "بدون برنامهٔ شیفت"}
      </div>
      <div className="mt-2.5 flex items-center gap-[7px]">
        <span className="size-[7px] rounded-full bg-primary" aria-hidden />
        <span className="text-[11.5px] font-medium text-secondary-foreground tabular-nums">
          {toPersianDigits(String(shift.count))} نوبت
        </span>
        {shift.load === "busy" ? (
          <span className="rounded-full bg-primary/12 px-2 py-[3px] text-[10.5px] font-medium text-accent-foreground">
            {LOAD_LABEL.busy}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{LOAD_LABEL[shift.load]}</span>
        )}
      </div>
    </div>
  )
}

/**
 * یک نوبتِ ثبت‌شده داخل خانهٔ ساعت.
 *
 * دکمه‌های گذار وضعیت («در ویزیت»، «انجام شد»، «غیبت»، «لغو») از زیر ردیف
 * برداشته شدند (تصمیم مالک ۲۰۲۶-۰۸-۱۱): کارِ ویزیت و ثبت خدمت جای خودش را دارد.
 * روی ردیف که می‌روی، فقط دو اقدام ظاهر می‌شود: **ویرایش** (به صفحهٔ همان جلسه)
 * و **لغو** (که دلیل می‌پرسد).
 */
function BookedRow({
  row,
  time,
  onCancel,
  onMove,
  onDeposit,
}: {
  row: BookedSlot
  time: string
  onCancel?: (row: BookedSlot) => void
  /** جابه‌جایی (v1.32): ردیف را «در دست جابه‌جایی» می‌کند تا ساعت مقصد انتخاب شود */
  onMove?: (row: BookedSlot) => void
  onDeposit?: (row: BookedSlot) => void
}) {
  const tone = STATUS[row.status]
  const dim = DIMMED.includes(row.status)
  const restricted = row.patientName === null
  const [metaOpen, setMetaOpen] = React.useState(false)
  // وضعیت پایانی اقدام ندارد؛ ردیف لاین دیگر هم اصلاً دست‌زدنی نیست
  const actionable = Boolean(row.id) && !["done", "no_show", "canceled", "expired"].includes(row.status)
  // جابه‌جایی فقط برای نوبتی که هنوز اتفاق نیفتاده — «رسیده» و «در ویزیت» یعنی
  // مراجع فیزیکی اینجاست و جابه‌جایی زمان بی‌معناست
  const movable = actionable && ["booked", "confirmed"].includes(row.status)
  const canDeposit = actionable && ["booked", "confirmed", "arrived"].includes(row.status)
  // پنل ویزیت برای فروش باز نیست (`requirePageRole`) — لینکش هم نه (فاز ۴)
  const canVisit = useCan("management", "secretary", "line")
  const [menuOpen, setMenuOpen] = React.useState(false)
  const deposit = row.depositAmount && row.depositAmount > 0 ? row.depositAmount : 0
  const meta = restricted
    ? "لاین دیگر"
    : dim && row.cancelReason
      ? `علت: ${row.cancelReason}`
      : [row.serviceName, row.providerName].filter(Boolean).join(" · ")
  const metaLabel = bookedRowMetaChipLabel({
    restricted,
    cancelReason: dim ? row.cancelReason : null,
    serviceName: row.serviceName,
    providerName: row.providerName,
    fallback: meta,
  })
  // Prefer one line; wrap the chip group when the column is tight. Name keeps a
  // min width so Persian words stay readable (never letter-shatter / truncate).
  const nameClass = `text-[12.5px] leading-5 break-words ${
    dim ? "text-status-canceled-fg" : ""
  } ${row.status === "canceled" ? "line-through" : ""}`
  return (
    <div
      className={`flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-[11px] bg-muted px-2.5 py-1.5 transition-colors sm:px-3 ${
        dim ? "opacity-75" : ""
      }`}
      title={meta || undefined}
    >
      <span
        dir="ltr"
        className={`w-10 shrink-0 text-[12px] font-medium tabular-nums sm:w-11 ${
          dim ? "text-status-canceled-fg" : ""
        }`}
      >
        {toPersianDigits(time)}
      </span>
      <span className={`h-5 w-[3px] shrink-0 self-center rounded-full ${tone.bar}`} aria-hidden />
      <div className="flex min-w-[9rem] flex-1 basis-[9rem] items-center gap-1 overflow-hidden">
        {row.patientId ? (
          <Link
            href={`/patients/${row.patientId}`}
            className={`${nameClass} min-w-0 underline-offset-2 hover:underline`}
          >
            {row.patientName}
          </Link>
        ) : (
          <span className={`${nameClass} min-w-0`}>{row.patientName ?? "رزرو"}</span>
        )}
        {meta ? (
          <Popover open={metaOpen} onOpenChange={setMetaOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`جزئیات نوبت: ${meta}`}
                title={meta}
                className="max-w-[3.5rem] shrink truncate rounded-full border border-dashed px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:border-primary hover:text-accent-foreground sm:max-w-[4.25rem]"
              >
                {metaLabel}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-2 text-[12px] leading-5">
              {meta}
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {actionable && (
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <button type="button" aria-label="اقدامات نوبت" className={BOOKED_ROW_MENU_BTN_CLASS}>
                <MoreHorizontal className="size-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-44 p-1.5">
              <div className="flex flex-col gap-0.5">
                {canVisit && (
                  <Link
                    href={visitHref(row.id!, row.startsAt)}
                    className="rounded-lg px-2.5 py-2 text-[12.5px] hover:bg-muted"
                    onClick={() => setMenuOpen(false)}
                  >
                    پرونده ویزیت
                  </Link>
                )}
                {movable && (
                  <button
                    type="button"
                    className="rounded-lg px-2.5 py-2 text-start text-[12.5px] hover:bg-muted"
                    onClick={() => {
                      setMenuOpen(false)
                      onMove?.(row)
                    }}
                  >
                    جابه‌جایی
                  </button>
                )}
                {canDeposit && (
                  <button
                    type="button"
                    className="rounded-lg px-2.5 py-2 text-start text-[12.5px] hover:bg-muted"
                    onClick={() => {
                      setMenuOpen(false)
                      onDeposit?.(row)
                    }}
                  >
                    بیعانه
                  </button>
                )}
                <button
                  type="button"
                  className="rounded-lg px-2.5 py-2 text-start text-[12.5px] text-status-canceled-fg hover:bg-muted"
                  onClick={() => {
                    setMenuOpen(false)
                    onCancel?.(row)
                  }}
                >
                  لغو
                </button>
              </div>
            </PopoverContent>
          </Popover>
        )}
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${tone.pill}`}>
          {STATUS_LABEL[row.status]}
        </span>
        {deposit > 0 && !dim && (
          <span
            className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-accent-foreground tabular-nums"
            title={formatRial(deposit)}
          >
            بیعانه {formatAmount(deposit)}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * خانهٔ یک ساعت. **همهٔ** نوبت‌های آن بازه را نشان می‌دهد، نه فقط اولی — دو پزشک
 * می‌توانند ساعت یکسان مراجع داشته باشند (باگ ۲۰۲۶-۰۸-۱۱: فقط `rows[0]` رندر
 * می‌شد، پس نوبت دوم نه دیده می‌شد نه جای ثبتش می‌ماند).
 * زیرشان همیشه یک کادر خط‌چین برای ثبت نوبت تازه در همان ساعت هست.
 */
export function HourRow({
  slot,
  picked,
  onPick,
  onCancel,
  onMove,
  onDeposit,
}: {
  slot: Slot
  picked: boolean
  onPick: () => void
  onCancel?: (row: BookedSlot) => void
  onMove?: (row: BookedSlot) => void
  onDeposit?: (row: BookedSlot) => void
}) {
  // ساعت پر، ردیف «افزودن» را همیشه نشان نمی‌دهد — فهرست را دوبرابر و شلوغ
  // می‌کرد. با `hover` روی خانه (یا `focus` روی یکی از ردیف‌هایش) پایینش
  // ظاهر می‌شود. ساعت خالی همان ردیف «آزاد» است و همیشه دیده می‌شود.
  // ponytail: خانه‌ای که همهٔ ردیف‌هایش «لاین دیگر» و غیرقابل‌فوکوس‌اند با
  // صفحه‌کلید ردیف افزودن نمی‌گیرد؛ اگر لازم شد یک دکمهٔ `sr-only` جایش می‌نشیند.
  const reveal = slot.rows.length > 0 && !picked
  return (
    <div className="group flex flex-col gap-1.5">
      {slot.rows.map((row, i) => (
        <BookedRow
          key={row.id ?? `${slot.time}-${i}`}
          row={row}
          time={slot.time}
          onCancel={onCancel}
          onMove={onMove}
          onDeposit={onDeposit}
        />
      ))}
      {/* ساعتِ «پر» دیگر قفل نیست (v1.81): چند نوبت در یک ساعت مجاز است؛ فقط
          خبر می‌دهد که همین ارائه‌دهنده آن ساعت نوبت دارد. روی لمسی `hover` نیست،
          پس ردیف افزودن در موبایل همیشه دیده می‌شود */}
      <button
        type="button"
        onClick={onPick}
        aria-pressed={picked}
        className={`w-full items-center gap-3 rounded-[11px] border border-dashed px-3 py-2.5 text-start transition-colors ${
          reveal ? "max-md:flex hidden group-focus-within:flex group-hover:flex" : "flex"
        } ${picked ? "border-primary bg-primary/8" : "border-input enabled:hover:border-primary"}`}
      >
        <span
          dir="ltr"
          className="w-11 shrink-0 text-[12px] font-medium text-muted-foreground tabular-nums"
        >
          {toPersianDigits(slot.time)}
        </span>
        <span
          className={`min-w-0 flex-1 truncate text-[12.5px] ${picked ? "text-accent-foreground" : "text-status-canceled"}`}
        >
          {picked
            ? "این ساعت انتخاب شد"
            : slot.taken
              ? "این ارائه‌دهنده نوبت دارد · افزودن نوبت دیگر"
              : slot.rows.length
                ? "افزودن در این ساعت"
                : "آزاد"}
        </span>
      </button>
    </div>
  )
}
