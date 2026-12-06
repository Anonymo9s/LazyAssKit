"use client"

// نمودارهای داشبورد مدیر (`7a` بعلاوهٔ `7b`) — بدون کتابخانه.
//
// قاعدهٔ طرح: هر ستون میله `height:100%` است و داخلش یک ریل `flex:1;min-height:0`
// دارد؛ درصد ارتفاع میله نسبت به همان ریل حساب می‌شود. درصد روی wrapper با
// ارتفاع خودکار صفر درمی‌آید و کارت نوار سفید می‌گیرد.
import { formatAmount } from "@/components/money"
import { toPersianDigits } from "@/lib/digits"

export const WEEKDAY_LABEL: Record<number, string> = {
  6: "شنبه",
  0: "یک‌شنبه",
  1: "دوشنبه",
  2: "سه‌شنبه",
  3: "چهارشنبه",
  4: "پنج‌شنبه",
  5: "جمعه",
}

export type WeekdayBar = { weekday: number; net: number; closed: boolean }

/** میلهٔ درآمد روزهای هفته — روزهای زیر میانگین کهربایی، اوج بنفش */
export function WeekdayBars({ rows }: { rows: WeekdayBar[] }) {
  const open = rows.filter((r) => !r.closed)
  const max = Math.max(1, ...open.map((r) => r.net))
  const avg = open.length ? open.reduce((s, r) => s + r.net, 0) / open.length : 0
  return (
    <div className="flex h-56 items-stretch gap-2">
      {rows.map((row) => {
        const pct = row.closed ? 0 : Math.round((row.net / max) * 100)
        const tone = row.net >= max ? "bg-primary" : row.net < avg ? "bg-status-booked" : "bg-chart-2"
        return (
          <div key={row.weekday} className="flex h-full flex-1 flex-col items-center gap-1.5">
            {/* `whitespace-nowrap` بعلاوهٔ قد ثابت: مبلغ کامل ریال در ستون
                باریک به دو خط می‌شکست و ریلِ همان ستون کوتاه‌تر می‌شد، یعنی
                ارتفاع میله‌ها دیگر با هم قابل مقایسه نبود */}
            {/* واحد در سربرگ کارت آمده (طرح)، پس اینجا فقط عدد — با «ریال» در
                ستون باریک به دو خط می‌شکست */}
            <span className="h-4 flex-none whitespace-nowrap text-[9.5px] text-muted-foreground tabular-nums">
              {row.closed ? "" : formatAmount(row.net)}
            </span>
            {/* ریل: `flex:1;min-height:0` — بدون این، درصد ارتفاع میله صفر می‌شود */}
            <div className="flex min-h-0 w-full flex-1 items-end">
              {row.closed ? (
                <div className="hatch-closed h-full w-full rounded-lg border border-dashed" />
              ) : (
                <div className={`w-full rounded-lg ${tone}`} style={{ height: `${Math.max(pct, 2)}%` }} />
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">{WEEKDAY_LABEL[row.weekday]}</span>
          </div>
        )
      })}
    </div>
  )
}

export type MixSlice = { category: string; net: number; records: number }

/**
 * نوار انباشتهٔ ترکیب درمان بعلاوهٔ راهنما.
 *
 * **یک مخرج و بس:** جمعِ همهٔ دسته‌ها. پیش‌تر عرضِ قطعه‌ها بر جمعِ چهار دستهٔ
 * برتر تقسیم می‌شد و درصدِ راهنما بر جمعِ کل، یعنی نوار همیشه کامل پر می‌شد ولی
 * درصدهایش به صد نمی‌رسید — دو مخرج در یک تصویر. حالا دسته‌های پنجم به بعد در
 * قطعهٔ «سایر» جمع می‌شوند، پس هم نوار پر است هم جمعِ درصدها صد.
 */
export function TreatmentMix({ rows }: { rows: MixSlice[] }) {
  const total = Math.max(
    1,
    rows.reduce((s, r) => s + r.net, 0),
  )
  const totalRecords = Math.max(
    1,
    rows.reduce((s, r) => s + r.records, 0),
  )
  const top = rows.slice(0, 4)
  const restNet = rows.slice(4).reduce((s, r) => s + r.net, 0)
  const slices = [
    ...top.map((r) => ({ key: r.category, label: r.category, net: r.net })),
    ...(restNet > 0 ? [{ key: "__rest", label: "سایر", net: restNet }] : []),
  ]
  const ramp = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"]
  const lead = top[0]
  return (
    <div className="space-y-3">
      {/* نوار انباشته: قطعه‌های جدا با فاصلهٔ ۲ و گوشهٔ ۶ (طرح) */}
      <div className="flex h-2.5 gap-[2px]">
        {slices.map((slice, i) => (
          <div
            key={slice.key}
            className={`rounded-md ${ramp[i]}`}
            style={{ width: `${(slice.net / total) * 100}%` }}
            title={slice.label}
          />
        ))}
      </div>
      <ul className="space-y-1.5">
        {slices.map((slice, i) => (
          <li key={slice.key} className="flex items-center gap-2 text-[12px]">
            <span className={`size-2 flex-none rounded-full ${ramp[i]}`} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            {/* طرح در راهنما **درصد** می‌گذارد نه مبلغ؛ مبلغ در `KPI` درآمد هست */}
            <span className="tabular-nums" title={formatAmount(slice.net)}>
              {toPersianDigits(String(Math.round((slice.net / total) * 100)))}٪
            </span>
          </li>
        ))}
      </ul>
      {lead && (
        <p className="text-[12px] text-muted-foreground">
          {lead.category} {toPersianDigits(String(Math.round((lead.net / total) * 100)))}٪ درآمد را با{" "}
          {/* شمارِ `records` رکوردِ خدمت است نه نوبت — برچسب از اول غلط بود */}
          {toPersianDigits(String(Math.round((lead.records / totalRecords) * 100)))}٪ خدمت‌ها می‌سازد
        </p>
      )}
    </div>
  )
}

export type HeatShift = { key: string; label: string; count: number }
export type HeatRow = { weekday: number; closed: boolean; shifts: HeatShift[] }

/**
 * نقشهٔ حرارتی روز×شیفت (`7b`). طرح **عدد داخل خانه نمی‌گذارد** — «تیره‌تر یعنی
 * پرتر» و بس؛ عدد خام تفسیر می‌خواهد و کار همین کارت نداشتنِ آن است. شمار واقعی
 * روی `title` می‌ماند تا اطلاعات از دست نرود.
 */
export function OccupancyHeatmap({ rows, reference }: { rows: HeatRow[]; reference: number }) {
  // ردیف‌ها از خودِ داده می‌آیند و با `key` وصل می‌شوند، نه با اندیس و نه با
  // فهرست ثابت «صبح/عصر» — برچسب شیفت در `tenants.config` تنظیم‌شدنی است و
  // برچسبِ کپی‌شده در رابط با آن نمی‌خواند.
  const shifts = rows[0]?.shifts ?? []
  return (
    <div className="space-y-[7px]">
      <div className="grid grid-cols-[2.5rem_repeat(7,1fr)] gap-[7px]">
        <span />
        {rows.map((row) => (
          <span key={row.weekday} className="text-center text-[11px] text-muted-foreground">
            {WEEKDAY_LABEL[row.weekday]}
          </span>
        ))}
      </div>
      {shifts.map(({ key, label }) => (
        <div key={key} className="grid grid-cols-[2.5rem_repeat(7,1fr)] items-stretch gap-[7px]">
          <span className="self-center text-[12px] text-muted-foreground">{label}</span>
          {rows.map((row) => {
            const count = row.shifts.find((s) => s.key === key)?.count ?? 0
            const ratio = reference > 0 ? count / reference : 0
            if (row.closed)
              return (
                <div
                  key={row.weekday}
                  role="img"
                  aria-label={`${label} ${WEEKDAY_LABEL[row.weekday]} — تعطیل`}
                  className="hatch-closed min-h-[72px] rounded-xl border border-dashed"
                />
              )
            // زیر نیمهٔ مرجع کهربایی است (هشدار)، بالاتر پلکان بنفش
            const tone =
              ratio < 0.5
                ? "bg-status-booked-bg"
                : ratio < 0.7
                  ? "bg-primary/25"
                  : ratio < 0.9
                    ? "bg-primary/55"
                    : "bg-primary"
            return (
              <div
                key={row.weekday}
                role="img"
                // بدون عدد داخل خانه، تنها حامل اطلاعات همین برچسب است؛ `title`
                // تنهایی به صفحه‌خوان نمی‌رسد
                aria-label={`${label} ${WEEKDAY_LABEL[row.weekday]} — ${toPersianDigits(String(count))} نوبت`}
                title={`${label} ${WEEKDAY_LABEL[row.weekday]} — ${toPersianDigits(String(count))} نوبت`}
                className={`min-h-[72px] rounded-xl ${tone}`}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}
