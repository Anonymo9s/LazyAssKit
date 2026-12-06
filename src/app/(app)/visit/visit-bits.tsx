"use client"

// اجزای پنل پزشک (طرح `4a`) — بنر بیمار، کارت بخش، ردیف صف امروز، ردیف سابقه.
// اندازه‌ها از بوم: بنر شعاع ۱۸ با پد ۱۸/۲۲، ردیف صف شعاع ۱۱ با پد ۹/۱۱،
// و ستون کناری ۳۵۲ در برابر ستون کار.
import Link from "next/link"

import { formatRial } from "@/components/money"
import { StatusPill } from "@/components/design-bits"
import { formatJalali, formatMinutes, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { PARTIAL_FILE_LABEL } from "@/lib/patient-file"
import type { VisitRow } from "@/lib/visit-types"

const MINUTE = 60_000

export type HistoryRow = {
  id: string
  serviceName: string
  providerName: string
  performedAt: string
  amount: number
  discount: number
}

/** کارت بخش طرح: تیتر ۱۴/۵۰۰ راست، توضیح ۱۱ خاکستری چپ */
export function SectionCard({
  title,
  meta,
  children,
}: {
  title: string
  meta?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-[16px] border bg-card px-[18px] py-[16px]">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[14px] font-medium">{title}</h2>
        {meta && <span className="text-[11px] text-muted-foreground">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

/**
 * بنر بیمارِ داخل ویزیت — خط سبز «هم‌اکنون داخل است» بالای نام، و اقدام
 * «پروندهٔ کامل» سمت مقابل. طرح «گالری قبل/بعد» هم دارد؛ چنین چیزی در سیستم
 * وجود ندارد و ساختنش یعنی دکمهٔ بی‌کار، پس نیامده.
 */
export function PatientBanner({ row, now }: { row: VisitRow; now: number }) {
  const name = row.patient?.name ?? "رزرو"
  const inVisit = row.status === "in_visit"
  const started = row.visitStartedAt
  const minutes =
    started && now ? Math.max(0, Math.round((now - Date.parse(started)) / MINUTE)) : null
  // مراجعی که از «روزِ من» انتخاب شده ممکن است هنوز داخل نرفته باشد
  const label = inVisit ? "هم‌اکنون در ویزیت" : row.status === "arrived" ? "رسیده، در صف" : "هنوز نرسیده"
  return (
    <header className="flex flex-wrap items-center justify-between gap-[18px] rounded-[18px] border border-primary/35 bg-card px-[16px] py-[16px] sm:px-[22px] sm:py-[18px]">
      <div className="flex min-w-0 items-center gap-[14px] sm:gap-[18px]">
        <span className="flex size-[48px] flex-none items-center justify-center rounded-full bg-primary/15 text-[18px] font-medium text-accent-foreground sm:size-[56px] sm:text-[20px]">
          {name.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <div
            className={`flex flex-wrap items-center gap-[8px] text-[11.5px] font-medium ${
              inVisit ? "text-status-done-fg" : "text-status-booked-fg"
            }`}
          >
            <span
              className={`size-[7px] rounded-full ${inVisit ? "bg-status-done" : "bg-status-booked"}`}
              aria-hidden
            />
            {label}
            {inVisit && started && (
              <span className="text-[10.5px] font-normal text-muted-foreground">
                از{" "}
                <span dir="ltr" className="tabular-nums">
                  {toPersianDigits(formatTehranTime(started))}
                </span>
                {minutes !== null && ` · ${formatMinutes(minutes)}`}
              </span>
            )}
          </div>
          <div className="mt-[6px] flex flex-wrap items-center gap-2">
            <h1 className="truncate font-heading text-[21px] font-medium sm:text-[24px]">{name}</h1>
            {row.patient?.fileStatus === "partial" && (
              <StatusPill tone="amber">{PARTIAL_FILE_LABEL}</StatusPill>
            )}
          </div>
          <p className="mt-[3px] truncate text-[12px] text-muted-foreground">
            {[
              row.patient?.code,
              `ساعت ${toPersianDigits(formatTehranTime(row.startsAt))}`,
              row.provider?.name,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
      {row.patient && (
        <Link
          href={`/patients/${row.patient.id}`}
          className="flex h-[40px] flex-none items-center rounded-[12px] border px-[16px] text-[13px] text-secondary-foreground transition-colors hover:bg-surface-hover max-md:h-[44px]"
        >
          پروندهٔ کامل
        </Link>
      )}
    </header>
  )
}

/** ردیف «صف امروز» ستون کناری — ردیفِ داخل ویزیت کادر و نقطهٔ رنگی می‌گیرد */
export function QueueLine({ row, active }: { row: VisitRow; active: boolean }) {
  const done = ["done", "no_show", "canceled", "expired"].includes(row.status)
  return (
    <li
      className={`flex items-center gap-[9px] rounded-[11px] px-[11px] py-[9px] ${
        active ? "border border-primary/35 bg-primary/14" : done ? "" : "bg-muted"
      }`}
    >
      <span
        dir="ltr"
        className={`flex-none text-[11px] font-medium tabular-nums ${
          active ? "text-accent-foreground" : "text-muted-foreground"
        } ${done ? "line-through" : ""}`}
      >
        {toPersianDigits(formatTehranTime(row.startsAt))}
      </span>
      <span
        className={`min-w-0 flex-1 truncate text-[11.5px] ${
          active ? "font-medium text-accent-foreground" : "text-secondary-foreground"
        } ${done ? "line-through" : ""}`}
      >
        {row.patient?.name ?? "رزرو"}
      </span>
      {active && <span className="size-[6px] flex-none rounded-full bg-primary" aria-hidden />}
      {done && <span className="flex-none text-[10px] text-status-done-fg">تمام</span>}
    </li>
  )
}

/** ردیف «سوابق بیمار» — عنوان و جزئیات راست، تاریخ چپ */
export function HistoryLine({ row }: { row: HistoryRow }) {
  return (
    <li className="flex items-start justify-between gap-3 rounded-[12px] bg-muted px-[13px] py-[11px]">
      <div className="min-w-0">
        <div className="truncate text-[12.5px] font-medium">{row.serviceName}</div>
        <div className="mt-[3px] truncate text-[10.5px] text-muted-foreground">
          {row.providerName}
          {row.amount > 0 && ` · ${formatRial(row.amount - row.discount)}`}
        </div>
      </div>
      <span className="flex-none text-[10.5px] whitespace-nowrap text-muted-foreground">
        {formatJalali(row.performedAt, "d MMMM")}
      </span>
    </li>
  )
}
