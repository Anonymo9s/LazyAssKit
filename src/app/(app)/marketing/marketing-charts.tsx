"use client"

// نمودارهای بازاریابی — بدون کتابخانه، مثل بقیهٔ نمودارهای هسته.
//
// `ConversionFunnel` و `ServiceDemand` در `v1.24` حذف شدند: قیف با ورودِ خودکارِ
// پذیرش یک پله شده بود، و سرنخِ خودکار خدمت ندارد پس آن نمودار همیشه خالی بود.
import { toPersianDigits } from "@/lib/digits"
import { pct, SOURCE_LABEL, type LeadSource } from "./lead-labels"

export type SourceRow = { source: LeadSource; patients: number }

export type MixRow = { key: string; label: string; n: number }

/**
 * نوار انباشته بعلاوهٔ راهنما — ردیف‌ها **از پیش مرتب‌شده** می‌آیند.
 *
 * **یک مخرج و بس:** جمعِ همهٔ ردیف‌ها. چهار ردیفِ برتر قطعهٔ خودشان را دارند و
 * بقیه در قطعهٔ «سایر» جمع می‌شوند، پس عرضِ نوار و درصدِ راهنما هر دو به یک عدد
 * تقسیم می‌شوند. (نوارِ «سبد درمان‌ها» همین‌جا لغزید: عرض بر جمع چهار دستهٔ برتر
 * و درصد بر جمع کل.)
 */
export function Mix({ rows, unit, empty }: { rows: MixRow[]; unit: string; empty: string }) {
  const total = rows.reduce((s, r) => s + r.n, 0)
  if (total === 0) return <p className="text-[12px] text-muted-foreground">{empty}</p>

  const rest = rows.slice(4).reduce((s, r) => s + r.n, 0)
  const slices = [...rows.slice(0, 4), ...(rest > 0 ? [{ key: "rest", label: "سایر", n: rest }] : [])]
  const ramp = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"]

  return (
    <div className="space-y-3">
      <div className="flex h-2.5 gap-[2px]">
        {slices.map((s, i) => (
          <div
            key={s.key}
            className={`rounded-md ${ramp[i]}`}
            style={{ width: `${(s.n / total) * 100}%` }}
            title={`${s.label}: ${toPersianDigits(String(s.n))}`}
          />
        ))}
      </div>
      <ul className="space-y-1.5">
        {slices.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2 text-[12px]">
            <span className={`size-2 flex-none rounded-full ${ramp[i]}`} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {toPersianDigits(String(s.n))} {unit}
            </span>
            <span className="tabular-nums">{pct(s.n / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * ترکیب منبع — «بیمارِ جدید از کجا آمد».
 *
 * از `v1.24` مخرج **بیمارِ جدید** است نه سرنخ: ستون «تبدیل» حذف شد چون هر ردیفِ
 * این نمودار خودش یک تبدیل است.
 */
export function SourceMix({ rows }: { rows: SourceRow[] }) {
  return (
    <Mix
      rows={rows.map((r) => ({ key: r.source, label: SOURCE_LABEL[r.source], n: r.patients }))}
      unit="بیمار"
      empty="در این بازه بیمار جدیدی ثبت نشده"
    />
  )
}
