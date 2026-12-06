"use client"

// اجزای «جریان امروز» — از روی کارت طرح `4b` پورت شده، نه از کد قبلی.
// اندازه‌ها مستقیم از بوم: کارت ارائه‌دهنده `315×155` شعاع ۱۶ با پد ۱۶/۱۸،
// ردیف صف شعاع ۱۳ با پد ۱۲/۱۴، و ردیف تمام‌شده شعاع ۱۲ با پد ۱۲/۱۳.
import { visitHref } from "@/lib/visit"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { formatRial } from "@/components/money"
import { formatJalali, formatMinutes, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import type { VisitRow } from "@/lib/visit-types"

const MINUTE = 60_000

/** «چند دقیقه داخل است» — از زمان سرور، نه از `Date.now()` هنگام رندر */
export function minutesSince(iso: string | null, now: number): number | null {
  if (!iso) return null
  return Math.max(0, Math.round((now - Date.parse(iso)) / MINUTE))
}

/**
 * متن انتظارِ ردیف صف. طرح سه حالت دارد («۸ دقیقه منتظر»، «تازه رسید»،
 * «زودتر آمد») ولی **زمان رسیدن ذخیره نمی‌شود** — فقط ساعت نوبت را داریم.
 * پس مبنا اختلاف با ساعتِ خودِ نوبت است: منفی یعنی زودتر آمده.
 */
export function waitLabel(row: VisitRow, now: number): string {
  if (!now) return ""
  const min = Math.round((now - Date.parse(row.startsAt)) / MINUTE)
  if (min < -1) return "زودتر آمد"
  if (min <= 2) return "تازه رسید"
  return `${formatMinutes(min)} منتظر`
}

/** سربرگ کارت ستونی طرح: تیتر ۱۴/۵۰۰ سمت راست، شمارش ۱۱٫۵ خاکستری سمت چپ */
export function ColumnCard({
  title,
  meta,
  children,
  className,
}: {
  title: string
  meta: string
  children: React.ReactNode
  /** تب موبایل با همین کارت‌ها ساخته می‌شود، پس باید بشود پنهانش کرد */
  className?: string
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-[16px] border bg-card", className)}>
      <div className="flex items-center justify-between gap-3 px-[18px] py-[16px]">
        <h2 className="text-[14px] font-medium">{title}</h2>
        <span className="text-[11.5px] text-muted-foreground">{meta}</span>
      </div>
      <div className="flex flex-col gap-[7px] px-[14px] pb-[12px]">{children}</div>
    </section>
  )
}

/**
 * کارت یک ارائه‌دهنده: یا کسی داخل ویزیت دارد یا آزاد است.
 * طرح می‌گفت «اتاق‌ها»؛ اتاق در `v1.6` حذف شد، پس ارائه‌دهنده جایش را گرفت.
 * حالت آزاد در طرح کادر خط‌چین دارد و اقدامش «فرستادن بیمار بعدی» است.
 */
export function ProviderCard({
  name,
  current,
  next,
  now,
  busy,
  onEnd,
  onSendIn,
}: {
  name: string
  current: VisitRow | null
  /** اولین مراجعِ **همین ارائه‌دهنده** که رسیده و منتظر است */
  next: VisitRow | null
  now: number
  busy: boolean
  onEnd: (row: VisitRow) => void
  onSendIn: (row: VisitRow) => void
}) {
  const elapsed = current ? minutesSince(current.visitStartedAt, now) : null
  const patient = current?.patient?.name ?? "رزرو"
  return (
    <article
      className={`flex flex-col rounded-[16px] px-[18px] py-[16px] ${
        current ? "border bg-card" : "border border-dashed border-input"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium">{name}</span>
        <span className="flex flex-none items-center gap-[6px] text-[11px] font-medium">
          <span
            className={`size-[6px] rounded-full ${current ? "bg-status-done" : "bg-status-canceled"}`}
            aria-hidden
          />
          <span className={current ? "text-status-done-fg" : "text-muted-foreground"}>
            {current ? "مشغول" : "آزاد"}
          </span>
        </span>
      </div>

      {current ? (
        <>
          <div className="mt-[13px] flex items-center gap-[11px]">
            <span className="flex size-[36px] flex-none items-center justify-center rounded-full bg-primary/15 text-[13px] font-medium text-accent-foreground">
              {patient.slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{patient}</div>
              <div className="truncate text-[10.5px] text-muted-foreground">
                {current.service.name}
                {elapsed !== null && ` · ${formatMinutes(elapsed)} داخل`}
              </div>
            </div>
          </div>
          {/* پذیرش هم باید بتواند داخل ویزیت را ویرایش کند: پزشک ممکن است اصلاً
              به سیستم دسترسی نداشته باشد و کسی باید خدمت را ثبت و تأیید کند
              (تصمیم مالک ۲۰۲۶-۰۸-۱۷). همهٔ مسیرهای این پنل از قبل به `secretary`
              اجازه می‌دادند؛ فقط راهِ رسیدن به آن نبود. ردیف «رزرو» لینک نمی‌گیرد
              چون پرونده‌اش برای این کاربر پنهان است. */}
          <div className="mt-[13px] grid grid-cols-2 gap-[7px]">
            {current.restricted ? (
              <span className="flex h-[36px] max-md:h-[44px] items-center justify-center rounded-[10px] text-[12px] text-muted-foreground">
                پروندهٔ لاین دیگر
              </span>
            ) : (
              <Link
                href={visitHref(current.id, current.startsAt)}
                className="flex h-[36px] max-md:h-[44px] items-center justify-center rounded-[10px] bg-background text-[12px] text-secondary-foreground transition-colors hover:bg-surface-sunken"
              >
                پروندهٔ ویزیت
              </Link>
            )}
            {/* یک اقدام اصلی روی هر کارت (v1.78): پایان ویزیت پررنگ، پرونده کم‌رنگ */}
            <button
              type="button"
              disabled={busy}
              onClick={() => onEnd(current)}
              className="h-[36px] max-md:h-[44px] rounded-[10px] border border-primary text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent disabled:opacity-50"
            >
              پایان ویزیت
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-[13px] flex h-[36px] items-center text-[12px] text-muted-foreground">
            کسی داخل نیست
          </p>
          <button
            type="button"
            disabled={busy || !next}
            onClick={() => next && onSendIn(next)}
            className="mt-[13px] h-[36px] max-md:h-[44px] rounded-[10px] border border-primary text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent disabled:border-input disabled:text-muted-foreground disabled:opacity-60"
          >
            فرستادن بیمار بعدی
          </button>
          {/* دکمهٔ غیرفعال دلیلش را می‌گوید (v1.78) — روی موبایل `title` دیده نمی‌شود */}
          {!next && (
            <span className="mt-[6px] text-[10.5px] text-muted-foreground">
              نوبت دیگری برای این ارائه‌دهنده در صف نیست
            </span>
          )}
        </>
      )}
    </article>
  )
}

/**
 * ردیف «نوبت‌های امروز».
 *
 * دکمهٔ «رسید» حذف شد (تصمیم مالک ۲۰۲۶-۰۸-۱۱): مراجع سر ساعتش رسیده فرض
 * می‌شود و همان یک دکمه مستقیم می‌فرستدش داخل. زدنِ خودِ ردیف صفحهٔ آن جلسه را
 * باز می‌کند.
 */
export function QueueRow({
  row,
  index,
  now,
  busy,
  onSendIn,
  onCancel,
}: {
  row: VisitRow
  index: number
  now: number
  busy: boolean
  onSendIn: (row: VisitRow) => void
  /** لغو یا غیبت با دلیل (فاز ۳) — بدون آن، مراجعِ نیامده تا آخر روز در صف می‌ماند */
  onCancel?: (row: VisitRow) => void
}) {
  // «برجسته» یعنی نفر بعدیِ نوبت، نه صرفاً ردیف اول فهرست
  const lead = index === 0
  return (
    <li
      className={`flex items-center gap-[12px] rounded-[13px] px-[14px] py-[12px] ${
        lead ? "border border-primary/40 bg-primary/6" : "bg-muted"
      }`}
    >
      <span
        className={`flex size-[24px] flex-none items-center justify-center rounded-[8px] text-[11.5px] font-semibold tabular-nums ${
          lead ? "bg-primary text-primary-foreground" : "bg-input text-secondary-foreground"
        }`}
      >
        {toPersianDigits(String(index + 1))}
      </span>
      {/* ردیفِ «رزرو» پروندهٔ لاین دیگر است — لینک نمی‌گیرد (فاز ۳)، همان قاعدهٔ کارت ارائه‌دهنده */}
      {row.restricted ? (
        <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{row.patient?.name ?? "رزرو"}</div>
        <div className="truncate text-[10.5px] text-muted-foreground">
          <span dir="ltr" className="tabular-nums">
            {toPersianDigits(formatTehranTime(row.startsAt))}
          </span>
          {" · "}
          {row.service.name}
          {row.provider ? ` · ${row.provider.name}` : ""}
        </div>
      </div>
      ) : (
        <Link href={visitHref(row.id, row.startsAt)} className="min-w-0 flex-1 hover:opacity-80">
        <div className="truncate text-[13px] font-medium">{row.patient?.name ?? "رزرو"}</div>
        <div className="truncate text-[10.5px] text-muted-foreground">
          <span dir="ltr" className="tabular-nums">
            {toPersianDigits(formatTehranTime(row.startsAt))}
          </span>
          {" · "}
          {row.service.name}
          {row.provider ? ` · ${row.provider.name}` : ""}
        </div>
      </Link>
      )}
      <span className="flex-none text-[11px] whitespace-nowrap text-muted-foreground">
        {waitLabel(row, now)}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => onSendIn(row)}
        className={`h-[36px] max-md:h-[44px] flex-none rounded-[10px] px-[15px] text-[12px] transition-colors disabled:opacity-50 ${
          lead
            ? "border border-primary font-medium text-accent-foreground hover:bg-accent"
            : "bg-secondary text-secondary-foreground hover:bg-surface-sunken"
        }`}
      >
        فرستادم داخل
      </button>
      {onCancel && !row.restricted && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onCancel(row)}
          className="h-[36px] max-md:h-[44px] flex-none rounded-[10px] px-[10px] text-[12px] text-status-canceled-fg transition-colors hover:bg-surface-hover disabled:opacity-50"
        >
          لغو
        </button>
      )}
    </li>
  )
}

/**
 * ویزیتِ بازماندهٔ روزهای قبل — کسی «پایان ویزیت» نزده. سرور این‌ها را بدون
 * خدمتِ ثبت‌شده هم می‌بندد (v1.75؛ پاک‌سازی است نه ویزیت زنده). اگر خدمتی واقعاً
 * انجام شده، اول از «پروندهٔ ویزیت» ثبت شود تا به صندوق برسد. ردیف «رزرو»
 * پروندهٔ لاین دیگر است و اقدامی نمی‌گیرد.
 */
export function StaleVisitRow({
  row,
  busy,
  onEnd,
  onCancel,
}: {
  row: VisitRow
  busy: boolean
  onEnd: (row: VisitRow) => void
  onCancel: (row: VisitRow) => void
}) {
  const action =
    "h-[36px] max-md:h-[44px] flex-none rounded-[10px] px-[14px] text-[12px] transition-colors disabled:opacity-50"
  return (
    <li className="flex flex-wrap items-center gap-[12px] rounded-[13px] bg-muted px-[14px] py-[12px]">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{row.patient?.name ?? "رزرو"}</div>
        <div className="truncate text-[10.5px] text-muted-foreground">
          {formatJalali(row.startsAt, "EEEE d MMMM")}
          {" · "}
          <span dir="ltr" className="tabular-nums">
            {toPersianDigits(formatTehranTime(row.startsAt))}
          </span>
          {" · "}
          {row.service.name}
          {row.provider ? ` · ${row.provider.name}` : ""}
        </div>
      </div>
      {row.restricted ? (
        <span className="flex-none text-[12px] text-muted-foreground">پروندهٔ لاین دیگر</span>
      ) : (
        <>
          <Link
            href={visitHref(row.id, row.startsAt)}
            className={`${action} border leading-[34px] text-secondary-foreground hover:bg-surface-hover`}
          >
            پروندهٔ ویزیت
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => onEnd(row)}
            className={`${action} border border-primary font-medium text-accent-foreground hover:bg-accent`}
          >
            پایان ویزیت
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancel(row)}
            className={`${action} text-status-canceled-fg hover:bg-surface-hover`}
          >
            لغو
          </button>
        </>
      )}
    </li>
  )
}

/** ردیف «منتظر تأیید» — همان کارِ پذیرش، حالا داخل خودِ «جریان امروز» */
export function PendingRow({
  row,
  busy,
  canConfirm,
  onConfirm,
}: {
  row: {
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
  busy: boolean
  canConfirm: boolean
  onConfirm: (recordId: string) => void
}) {
  return (
    <li className="flex flex-wrap items-center gap-[12px] rounded-[13px] bg-muted px-[14px] py-[12px]">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">
          {row.patientName}
          <span className="text-muted-foreground"> · {row.patientCode}</span>
        </div>
        <div className="truncate text-[10.5px] text-muted-foreground">
          <span dir="ltr" className="tabular-nums">
            {toPersianDigits(formatTehranTime(row.performedAt))}
          </span>
          {" · "}
          {row.serviceName} · {row.providerName}
        </div>
      </div>
      <span className="flex-none text-[12.5px] tabular-nums">
        {formatRial(row.amount - row.discount)}
      </span>
      {row.appointmentId && (
        <Link
          href={visitHref(row.appointmentId, row.performedAt)}
          className="h-[36px] max-md:h-[44px] flex-none rounded-[10px] border px-[14px] text-[12px] leading-[34px] text-secondary-foreground transition-colors hover:bg-surface-hover"
        >
          دیدن جلسه
        </Link>
      )}
      {canConfirm ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => onConfirm(row.id)}
          className="h-[36px] max-md:h-[44px] flex-none rounded-[10px] border border-primary px-[15px] text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          تأیید
        </button>
      ) : (
        // دلیل به‌جای دکمهٔ خاموش (v1.78): `title` روی موبایل دیده نمی‌شد
        <span className="flex-none text-[11px] text-muted-foreground">فقط مدیریت تأیید می‌کند</span>
      )}
    </li>
  )
}

/** چیپ وضعیت ستون «تمام‌شده» — طرح اینجا نقطه ندارد، فقط ته‌رنگ */
function SettleChip({ row }: { row: VisitRow }) {
  // تأییدنشده قبل از پول می‌آید: تا معلوم نشود چه کاری انجام شده، بدهی معنا ندارد
  if (row.totals.unconfirmed > 0) {
    return (
      <span className="flex-none rounded-full bg-status-noshow/12 px-[9px] py-[3px] text-[10.5px] font-medium text-status-noshow-fg">
        تأیید نشده
      </span>
    )
  }
  if (row.totals.total === 0) {
    return (
      <span className="flex-none rounded-full bg-secondary px-[9px] py-[3px] text-[10.5px] font-medium text-secondary-foreground">
        بدون هزینه
      </span>
    )
  }
  const tone = row.totals.settled
    ? "bg-status-done/12 text-status-done-fg"
    : "bg-status-booked/14 text-status-booked-fg"
  return (
    <span className={`flex-none rounded-full px-[9px] py-[3px] text-[10.5px] font-medium ${tone}`}>
      {row.totals.settled ? "تسویه شد" : "تسویه نشده"}
    </span>
  )
}

/**
 * ردیف ستون «تمام‌شده» — نام و چیپ در یک خط، خدمت و مبلغ خط پایین.
 * خدمتِ تأییدنشدهٔ پزشک همین‌جا با یک دکمه تأیید می‌شود؛ پذیرش برای این کار
 * لازم نیست جای دیگری برود.
 */
export function DoneRow({ row }: { row: VisitRow }) {
  // تأیید اینجا نیست (تصمیم مالک ۲۰۲۶-۰۸-۱۱): این صفحه دو برابر می‌شد. کارِ
  // تأیید خانهٔ خودش را دارد («تأییدها») و ردیف فقط به **صفحهٔ همان جلسه** می‌رود.
  return (
    <li className="rounded-[12px] bg-muted px-[13px] py-[12px]">
      <Link href={visitHref(row.id, row.startsAt)} className="block transition-opacity hover:opacity-80">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12.5px] font-medium">{row.patient?.name ?? "رزرو"}</span>
          <SettleChip row={row} />
        </div>
        <div className="mt-[3px] truncate text-[10.5px] text-muted-foreground">
          {row.service.name}
          {row.totals.total > 0 ? ` · ${formatRial(row.totals.total)}` : " · بدون هزینه"}
        </div>
      </Link>
    </li>
  )
}
