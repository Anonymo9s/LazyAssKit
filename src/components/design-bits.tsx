// اجزای مشترک طرح «ویشنو» (بریف: ردیف KPI، pill وضعیت، نمودار area، حالت خالی).
// عمداً یک فایل است: هر کدام چند خط‌اند و همیشه با هم استفاده می‌شوند.
import Link from "next/link"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { toPersianDigits } from "@/lib/digits"
import { formatJalali, fromIsoDateOnly } from "@/lib/date"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/**
 * سربرگ صفحه — در طرح `V2` یک **نوار سفید تمام‌عرض** است، نه بلوکی داخل ستون
 * محتوا (`README §3`؛ در `1e`، `2a`، `5a`، `5b`، `7a` و `8b` همین است):
 * خط توضیح ۱۲٫۵ خاکستری، تیتر ۲۴/۵۰۰ با فاصلهٔ ۳، و اقدام اصلی سمت مقابل.
 *
 * چون تمام‌عرض است، صفحه‌ای که از این استفاده می‌کند نباید خودش `padding` افقی
 * داشته باشد؛ محتوایش را در یک `div` با `px-[26px] py-5` بگذارد.
 */
export function PageHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: string
  title: string
  children?: React.ReactNode
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b bg-card px-[26px] py-[22px]">
      <div>
        {eyebrow && <div className="text-[12.5px] text-muted-foreground">{eyebrow}</div>}
        <h1 className="mt-[3px] font-heading text-[24px] font-medium">{title}</h1>
      </div>
      {/* `flex-wrap` لازم است: ناحیهٔ اقدامِ چندتایی (فیلتر بعلاوهٔ دکمه) روی
          موبایل وگرنه از لبه بیرون می‌زد */}
      {children && <div className="flex flex-wrap items-center gap-[10px]">{children}</div>}
    </header>
  )
}

/**
 * `pill` تغییر درصدی. رشد سبز، افت قرمز — و علامت منفی `U+2212` داخل جداکنندهٔ
 * جهت، وگرنه در جملهٔ راست‌به‌چپ سر عدد می‌پرد.
 */
export function DeltaPill({ current, previous }: { current: number; previous: number }) {
  // بدون مبنای قبلی، درصد بی‌معناست — «تازه» درست‌تر از «۱۰۰٪+» است
  if (!previous) {
    return current ? (
      <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
        تازه
      </span>
    ) : null
  }
  const pct = Math.round(((current - previous) / Math.abs(previous)) * 100)
  const up = pct >= 0
  const digits = toPersianDigits(String(Math.abs(pct)))
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-1 text-[11px] font-medium",
        up ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-destructive/12 text-destructive",
      )}
    >
      {up ? `⁦+${digits}⁩٪` : `⁦−${digits}⁩٪`}
    </span>
  )
}

/** کارت KPI — چیپ آیکون tint‌دار، برچسب کوچک، عدد بزرگ tabular */
export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  delta,
}: {
  icon: LucideIcon
  label: string
  value: React.ReactNode
  hint?: string
  delta?: React.ReactNode
}) {
  return (
    // موبایل: افقی. شبکهٔ دسکتاپ در موبایل تک‌ستونه می‌شد و هر کارت حدود ۱۶۸
    // پیکسل ارتفاع می‌گرفت که بیشترش خالی بود — چهار عدد یعنی ۷۰۰ پیکسل
    // اسکرول. با چیدمان افقی همان چهار عدد در ۳۲۰ پیکسل می‌نشینند.
    <div className="rounded-2xl border bg-card p-4 max-md:flex max-md:items-center max-md:gap-[12px] max-md:p-[13px]">
      <div className="flex items-center justify-between max-md:contents">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground max-md:size-9 max-md:shrink-0">
          <Icon className="size-[18px]" strokeWidth={1.5} />
        </div>
        {/* `order` تا در حالت افقی، تغییر نسبت به بازهٔ قبل کنار عدد بنشیند */}
        <span className="max-md:order-3 max-md:shrink-0">{delta}</span>
      </div>
      <div className="max-md:order-2 max-md:min-w-0 max-md:flex-1">
        <div className="mt-3 text-[13px] text-muted-foreground max-md:mt-0 max-md:text-[12px]">
          {label}
        </div>
        <div className="mt-1 font-heading text-2xl font-semibold max-md:mt-[2px] max-md:text-[19px]">
          {value}
        </div>
        {hint && (
          <div className="mt-1.5 text-[11px] text-muted-foreground max-md:mt-[2px] max-md:text-[10.5px]">
            {hint}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * رنگ‌ها از توکن‌های وضعیت `README §4` می‌آیند، نه از پالت `Tailwind`:
 * ته‌رنگ ۱۲–۱۴ درصدِ خودِ رنگ با متنِ تیره‌ترِ همان طیف.
 */
const PILL_TONES = {
  green: "bg-status-done/12 text-status-done-fg",
  amber: "bg-status-booked-bg text-status-booked-fg",
  red: "bg-status-noshow/12 text-status-noshow-fg",
  blue: "bg-status-confirmed/12 text-status-confirmed-fg",
  gray: "bg-status-canceled/14 text-status-canceled-fg",
  accent: "bg-accent text-accent-foreground",
} as const

export type PillTone = keyof typeof PILL_TONES

/** pill وضعیت جدول: پس‌زمینهٔ کم‌رنگ بعلاوهٔ نقطهٔ هم‌رنگ (بریف §جدول‌ها) */
export function StatusPill({ tone = "gray", children }: { tone?: PillTone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium",
        PILL_TONES[tone],
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  )
}

/**
 * کارتِ فهرست — قابِ سفیدِ گردِ ردیف‌ها. جداکنندهٔ ردیف‌ها با `divide-y` است،
 * نه `border-t`ِ شرطی روی هر ردیف: شمارشِ اندیس در چهار صفحه تکرار شده بود و
 * ردیفِ اولِ هر کدام یک `if` جدا داشت.
 */
export function ListCard({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("divide-y overflow-hidden rounded-2xl border bg-card", className)}>
      {children}
    </div>
  )
}

/**
 * ردیفِ فهرستِ شخص‌محور — نشانِ حرف اول، نام، خط زیرین، و هر چه در `children`
 * بیاید (pill، تاریخ، دکمه) سمت مقابل می‌نشیند.
 *
 * چرا یک‌جا شد: همین ردیف در `/patients`، `/recalls`، `/reception` و `/users`
 * چهار بار کپی شده بود و مقیاس‌ها **از هم دور افتاده بودند** — نام جایی
 * `text-sm` و جایی `text-[13px]`، خط زیرین `۱۱` و `۱۱٫۵`، پد عمودی `۳` و `۳٫۵`.
 * عددِ قطعی همان اکثریت است: نام `۱۳`، زیرین `۱۱`، پد `۳٫۵`.
 *
 * `onClick` ردیف را به `button` تبدیل می‌کند؛ بدون آن `div` می‌ماند تا ردیفِ
 * غیرقابل‌کلیک، نقشِ دکمه به صفحه‌خوان اعلام نکند.
 */
export function ListRow({
  initial,
  title,
  subtitle,
  onClick,
  /** روی موبایل ستونی شود — ردیفی که اقدام‌های زیاد دارد وگرنه له می‌شود */
  stack,
  /** اقدامِ مستقل از ردیف (مثل تیک) — بیرونِ دکمهٔ ردیف رندر می‌شود */
  action,
  children,
}: {
  initial: string
  title: React.ReactNode
  subtitle?: React.ReactNode
  onClick?: () => void
  stack?: boolean
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  const body = (
    <>
      <span className="flex size-10 flex-none items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground">
        {initial}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-[13px] font-medium", stack ? "sm:truncate" : "truncate")}>{title}</span>
        {subtitle &&
          (stack ? (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="mt-0.5 block w-full text-start text-[11px] leading-5 text-muted-foreground line-clamp-2"
                >
                  {subtitle}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[min(100vw-2rem,20rem)] p-2 text-[12px] leading-5">
                {subtitle}
              </PopoverContent>
            </Popover>
          ) : (
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{subtitle}</span>
          ))}
      </span>
      {children}
    </>
  )
  const className = cn(
    "flex w-full items-center gap-3.5 px-4 py-3.5 text-start transition-colors",
    stack && "flex-col items-stretch gap-2.5 sm:flex-row sm:items-center sm:gap-3.5",
    onClick && "hover:bg-muted/40",
  )
  if (!onClick) return <div className={className}>{body}</div>
  const row = (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  )
  /**
   * `action` **بیرونِ** دکمهٔ ردیف می‌نشیند: ردیفِ کلیک‌شونده خودش یک `button`
   * است و `button` تودرتو `HTML` نامعتبر و خطای `hydration` است. هر اقدامی که
   * باید مستقل از بازکردنِ ردیف کار کند از این در می‌آید.
   */
  if (!action) return row
  return (
    <div className="flex w-full items-center">
      <span className="min-w-0 flex-1">{row}</span>
      <span className="flex-none pe-4">{action}</span>
    </div>
  )
}

/** حالت خالی — بریف: هر فهرست یکی دارد */
/**
 * `action` (v1.79): صفحهٔ خالی قدم بعدی را همان‌جا می‌دهد — «موردی نیست» به
 * تنهایی کاربر تازه را رها می‌کرد. لینک یا دکمه، هر کدام که کار را انجام دهد.
 */
export function EmptyState({
  icon: Icon,
  children,
  action,
}: {
  icon: LucideIcon
  children: React.ReactNode
  action?: { label: string; href: string } | { label: string; onClick: () => void }
}) {
  const actionClass =
    "mt-2 flex min-h-[38px] max-md:min-h-[44px] items-center rounded-[10px] border border-primary px-4 text-[12.5px] font-medium text-accent-foreground transition-colors hover:bg-accent"
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center">
      <Icon className="size-7 text-muted-foreground/45" strokeWidth={1.5} />
      <p className="text-sm text-muted-foreground">{children}</p>
      {action &&
        ("href" in action ? (
          <Link href={action.href} className={actionClass}>
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className={actionClass}>
            {action.label}
          </button>
        ))}
    </div>
  )
}

/** نوار پیشرفت باریک و گرد (کارت‌های لیستی بریف) */
export function ProgressBar({ ratio }: { ratio: number }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0)) * 100
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
    </div>
  )
}

/** اسکلت بارگذاری — بریف: skeleton، نه spinner */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-muted", className)} />
}

export type SeriesPoint = { day: string; net: number; previous: boolean }

/**
 * نمودار `area` بدون کتابخانه — چند ده نقطه است و `SVG` خام از هر وابستگی نموداری
 * کوچک‌تر و سبک‌تر درمی‌آید. خط پررنگ بازهٔ جاری، خط خاکستری بازهٔ قبلی.
 * محور افقی راست‌به‌چپ است (`scaleX(-1)` روی گروه، متن‌ها بیرون از آن).
 */
export function RevenueChart({
  points,
  /** برچسب دسترس‌پذیری — همین نمودار روند سرنخ را هم می‌کشد، نه فقط درآمد */
  label = "روند درآمد",
}: {
  points: SeriesPoint[]
  label?: string
}) {
  const current = points.filter((p) => !p.previous)
  const previous = points.filter((p) => p.previous)
  const max = Math.max(1, ...points.map((p) => p.net))
  const W = 900
  const H = 190

  const path = (series: SeriesPoint[]) => {
    if (!series.length) return ""
    const step = series.length > 1 ? W / (series.length - 1) : 0
    return series
      .map((p, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)} ${(H - (p.net / max) * (H - 20)).toFixed(1)}`)
      .join(" ")
  }
  const line = path(current)

  // محور تاریخ کارت `2a`. بیرون از `svg` رندر می‌شود چون `preserveAspectRatio="none"`
  // متن را کش می‌آورد. پنج برچسب کافی است — بیشتر روی هم می‌افتد.
  const ticks = axisTicks(current, 5)

  return (
    <div className="space-y-2">
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-[190px] w-full" preserveAspectRatio="none" role="img" aria-label={label}>
      <defs>
        <linearGradient id="revfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* گرید سبک — بریف: فقط خط‌چین افقی خیلی کم‌رنگ */}
      {[40, 90, 140].map((y) => (
        <line key={y} x1="0" y1={y} x2={W} y2={y} stroke="var(--border)" strokeDasharray="4 6" />
      ))}
      <g transform={`translate(${W} 0) scale(-1 1)`}>
        {previous.length > 1 && (
          <path d={path(previous)} fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
        )}
        {line && <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#revfill)" stroke="none" />}
        {line && <path d={line} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
      </g>
    </svg>
    {ticks.length > 1 && (
      // جهت `rtl` ارثی است، پس اولین عضو سمت راست می‌نشیند — همان‌جا که
      // قدیمی‌ترین نقطهٔ نمودارِ آینه‌شده است
      <div className="flex justify-between px-1 text-[11px] text-muted-foreground">
        {ticks.map((t) => (
          <span key={t.day}>{t.label}</span>
        ))}
      </div>
    )}
    </div>
  )
}

/** حداکثر `count` برچسب تاریخ با فاصلهٔ یکنواخت، همیشه شاملِ دو سرِ بازه */
function axisTicks(series: SeriesPoint[], count: number) {
  if (series.length < 2) return []
  const step = (series.length - 1) / (Math.min(count, series.length) - 1)
  const picked = Array.from({ length: Math.min(count, series.length) }, (_, i) =>
    series[Math.round(i * step)],
  )
  return picked
    .filter((p): p is SeriesPoint => Boolean(p))
    .map((p) => {
      const date = fromIsoDateOnly(p.day)
      return { day: p.day, label: date ? formatJalali(date, "d MMMM") : "" }
    })
}
