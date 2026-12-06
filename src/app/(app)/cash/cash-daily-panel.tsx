"use client"

/**
 * ص3 daily panel vs exact legacy SumStat strip (rollback when dailyPanel OFF).
 */
import * as React from "react"
import { formatRial } from "@/components/money"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"

export type DayMethodTotals = Partial<
  Record<"pos" | "cash" | "transfer" | "cheque" | "credit", number>
>

export type CashDayStripProps = {
  received: number
  olderVisits: number
  pkgReceived: number
  deferred: number
  byMethod: DayMethodTotals
  outstanding: number
  discounts: number
  /** Held بیعانه breakdown — shown only on the new panel; never added into received */
  depositHeld: number
}

function SumStat({
  label,
  value,
  amber,
  primary,
}: {
  label: string
  value: string
  amber?: boolean
  primary?: boolean
}) {
  return (
    <div className={primary ? "min-w-0" : undefined}>
      <div
        className={
          primary
            ? "text-[11px] font-medium text-muted-foreground"
            : "text-[11px] text-muted-foreground"
        }
      >
        {label}
      </div>
      <div
        className={
          amber
            ? "text-[15px] font-semibold tabular-nums text-amber-700 dark:text-amber-400"
            : primary
              ? "text-[17px] font-semibold tabular-nums tracking-tight"
              : "text-[14px] font-medium tabular-nums"
        }
      >
        {value}
      </div>
    </div>
  )
}

function Divider() {
  return <span className="h-6 w-px bg-border" aria-hidden />
}

/** Exact pre-ص3 flat strip — used when `cashDailyPanel` is OFF. */
export function CashLegacyDayStrip({
  received,
  olderVisits,
  pkgReceived,
  deferred,
  byMethod,
  outstanding,
  discounts,
}: Omit<CashDayStripProps, "depositHeld">) {
  return (
    <div
      data-cash-day-strip="legacy"
      className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl border bg-card px-[18px] py-3.5"
    >
      <SumStat label="دریافتی این روز" value={formatRial(received)} />
      {olderVisits > 0 && (
        <>
          <Divider />
          <SumStat label="بابت امروز" value={formatRial(received - olderVisits)} />
          <Divider />
          <SumStat label="وصول بدهی قبلی" value={formatRial(olderVisits)} />
        </>
      )}
      {pkgReceived !== 0 && (
        <>
          <Divider />
          <SumStat label="سهم دوره‌ها" value={formatRial(pkgReceived)} />
        </>
      )}
      {deferred > 0 && (
        <>
          <Divider />
          <SumStat label="چک و نسیه" value={formatRial(deferred)} />
        </>
      )}
      {(["pos", "transfer", "cash"] as const).map((m) => (
        <React.Fragment key={m}>
          <Divider />
          <SumStat label={PAYMENT_METHOD_LABEL[m]} value={formatRial(byMethod?.[m] ?? 0)} />
        </React.Fragment>
      ))}
      <Divider />
      <SumStat label="ماندهٔ پرداخت‌نشده" value={formatRial(outstanding)} amber />
      <Divider />
      <SumStat label="تخفیف" value={formatRial(discounts)} />
    </div>
  )
}

/** ص3 daily panel — receipts, methods, remaining, discount, بیعانه breakdown. */
export function CashDailyPanel({
  received,
  olderVisits,
  pkgReceived,
  deferred,
  byMethod,
  outstanding,
  discounts,
  depositHeld,
}: CashDayStripProps) {
  return (
    <section
      data-cash-day-strip="panel"
      aria-label="پنل روزانه صندوق"
      className="rounded-2xl border bg-card px-[18px] py-4"
    >
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <SumStat label="دریافتی این روز" value={formatRial(received)} primary />
        {olderVisits > 0 && (
          <>
            <Divider />
            <SumStat label="بابت امروز" value={formatRial(received - olderVisits)} />
            <Divider />
            <SumStat label="وصول بدهی قبلی" value={formatRial(olderVisits)} />
          </>
        )}
        {pkgReceived !== 0 && (
          <>
            <Divider />
            <SumStat label="سهم دوره‌ها" value={formatRial(pkgReceived)} />
          </>
        )}
        {deferred > 0 && (
          <>
            <Divider />
            <SumStat label="چک و نسیه" value={formatRial(deferred)} />
          </>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-border/70 pt-3">
        {(["pos", "transfer", "cash"] as const).map((m) => (
          <React.Fragment key={m}>
            {m !== "pos" ? <Divider /> : null}
            <SumStat label={PAYMENT_METHOD_LABEL[m]} value={formatRial(byMethod?.[m] ?? 0)} />
          </React.Fragment>
        ))}
        <Divider />
        <SumStat label="ماندهٔ پرداخت‌نشده" value={formatRial(outstanding)} amber />
        <Divider />
        <SumStat label="تخفیف" value={formatRial(discounts)} />
        <Divider />
        <SumStat
          label="بیعانهٔ قفل‌شده"
          value={formatRial(depositHeld)}
        />
      </div>
    </section>
  )
}
