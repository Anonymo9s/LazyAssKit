"use client"

// «روزِ من» = خودِ کارت `9a` (عرض ۴۰۲).
//
// از روی کارت پورت شده، نه پولیشِ کد قبلی. اندازه‌ها مستقیم از بوم طرح:
// سربرگ با آواتار ۴۲، سه کارت آمار ۱۱۵×۷۷، جداکنندهٔ نقطه‌دار «همین حالا»،
// کارت نوبت جاری ۱۷۵ با کادر رنگ اصلی، و ردیف‌های ۷۴ پیکسلی «بعد از این».
// قاب آیفون طرح عمداً پورت نشده (`README §9`: پوستهٔ نمایشی است)، ولی خودِ صفحه
// از پوستهٔ اپ بیرون آمده تا مثل طرح تمام‌قد باشد — توضیح در `layout.tsx` کنارش.
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Skeleton } from "@/components/design-bits"
import { useSession } from "@/components/session-context"
import { ReferralDialog } from "../appointments/referral-dialog"
import { formatJalali, formatTehranTime, tehranIsoDate } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { nextInQueue, queueOrder, visitHref } from "@/lib/visit"
import type { VisitRow, VisitsResponse } from "@/lib/visit-types"

const DONE_STATUSES = ["done", "no_show", "canceled", "expired"]

/** ساعت پایان آخرین نوبتِ **زنده** — نوبت لغوشده/منقضی ساعت پایان کار را نمی‌کشد */
function lastEnd(rows: VisitRow[]): string | null {
  const ends = rows
    .filter((r) => !["canceled", "no_show", "expired"].includes(r.status))
    .map((r) => r.endsAt)
    .sort()
  return ends.length ? formatTehranTime(ends[ends.length - 1]) : null
}

/** مدت نوبت به دقیقه — طرح زیر هر ساعت «۴۵ دق» می‌نویسد */
function durationMin(row: VisitRow): string {
  const min = Math.round((Date.parse(row.endsAt) - Date.parse(row.startsAt)) / 60_000)
  return `${toPersianDigits(String(min))} دق`
}

/** کارت آمار طرح: برچسب ۱۱ بالا، عدد ۱۹/۶۰۰ پایین */
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex-1 rounded-[14px] border bg-card px-[13px] py-[12px]">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-[5px] text-[19px] font-semibold tabular-nums">{value}</div>
    </div>
  )
}

/**
 * جداکنندهٔ بخش. «همین حالا» نقطهٔ رنگ اصلی و متن رنگی دارد، «بعد از این»
 * خاکستری و بی‌نقطه است — همان تفکیکی که خودِ کارت می‌گذارد.
 */
function Divider({ now, children }: { now?: boolean; children: React.ReactNode }) {
  return (
    <div className={`flex items-center gap-[9px] ${now ? "pt-[4px]" : "pt-[6px]"}`}>
      {now && <span className="size-[7px] flex-none rounded-full bg-primary" aria-hidden />}
      <span
        className={`flex-none text-[12px] font-medium ${now ? "text-accent-foreground" : "text-muted-foreground"}`}
      >
        {children}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

export function MyDayView() {
  const router = useRouter()
  const session = useSession()
  const [rows, setRows] = React.useState<VisitRow[]>([])
  const [loading, setLoading] = React.useState(true)
  /** شکست بارگذاری ≠ «امروز نوبتی در انتظار شما نیست» */
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const today = React.useMemo(() => tehranIsoDate(new Date()), [])

  /** یک‌بار موفق شده باشیم؛ نوسازی خاموش نباید صفحهٔ پر را با خطای کامل عوض کند */
  const loadedOk = React.useRef(false)
  /** `silent` برای نو کردنِ خودکار است — خطای شبکه نباید هر دقیقه توست بدهد */
  const load = React.useCallback(
    (silent = false) => {
      let stale = false
      apiFetch<VisitsResponse>(`/api/v1/visits?day=${today}`)
        .then((r) => {
          if (stale) return
          setRows(r.rows)
          setLoadError(null)
          loadedOk.current = true
        })
        .catch((e: Error) => {
          if (stale) return
          // بار اول (یا هنوز بدون داده): خطای کامل + توست؛ نوسازی خاموش فقط اگر هنوز خالی است
          if (!silent || !loadedOk.current) {
            setLoadError(e.message)
            if (!silent) toast.error(e.message)
          }
        })
        .finally(() => !stale && setLoading(false))
      return () => {
        stale = true
      }
    },
    [today],
  )

  // صفحه ساعت‌ها باز می‌ماند و پذیرش پشت سرِ تکنسین «رسیده» می‌زند، پس نمای
  // یک‌بار‌خوانده بیات می‌شود. همان الگوی `usePendingCount` در `app-nav`: یک
  // `interval` سبک و پاک‌کردنش. پیش از هر بار، درخواستِ قبلی بی‌اثر می‌شود تا
  // پاسخِ کُندِ عقب‌مانده روی دادهٔ تازه‌تر ننشیند.
  React.useEffect(() => {
    let stop = load()
    const timer = setInterval(() => {
      stop()
      stop = load(true)
    }, 90_000)
    return () => {
      stop()
      clearInterval(timer)
    }
  }, [load])

  // «ردیف گذشته کم‌رنگ» به ساعت دیواری نیاز دارد، ولی `Date.now()` هنگام رندر
  // هم `lint` را می‌شکند هم هیدراسیون را. پس `null` شروع می‌شود (سرور و اولین
  // رندر مرورگر یکی می‌مانند) و مقدارش فقط از داخل تایمر می‌آید، نه از بدنهٔ `effect`
  const [now, setNow] = React.useState<number | null>(null)
  React.useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])

  const current =
    rows.find((r) => r.status === "in_visit") ??
    nextInQueue(rows)
  const remaining = rows.filter((r) => !DONE_STATUSES.includes(r.status))
  const upcoming = queueOrder(remaining.filter((r) => r.id !== current?.id))

  /**
   * «شروع درمان» مراجع را داخل ویزیت می‌برد و **بعد صفحهٔ ویزیت را باز می‌کند** —
   * پزشک از این صفحه فقط می‌خواهد وارد کار شود، نه اینکه همین‌جا بماند.
   * اگر از قبل داخل ویزیت است، فقط می‌رود آن‌جا.
   */
  async function start() {
    if (!current) return
    const target = visitHref(current.id, current.startsAt)
    if (current.status === "in_visit") return router.push(target)
    setBusy(true)
    try {
      await apiFetch(`/api/v1/appointments/${current.id}`, {
        method: "PATCH",
        body: { status: "in_visit" },
      })
      router.push(target)
    } catch (e) {
      toast.error((e as Error).message)
      setBusy(false)
    }
  }

  if (loading) return <Skeleton className="m-4 h-64" />

  if (loadError) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-5 py-16 text-center md:max-w-5xl">
        <p className="text-[13.5px] font-medium">روز شما بارگذاری نشد</p>
        <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true)
            setLoadError(null)
            load()
          }}
          className="h-[44px] rounded-[12px] border border-primary px-4 text-[13px] font-medium text-accent-foreground transition-colors hover:bg-accent"
        >
          تلاش دوباره
        </button>
      </div>
    )
  }

  const doctor = current?.provider?.name ?? null

  return (
    // فاصلهٔ بخش‌ها ۱۶ است و فاصلهٔ درونِ فهرست ۱۱ — در کارت این دو فرق دارند.
    // روی موبایل عیناً ستون ۴۰۲ کارت `9a`؛ روی دسکتاپ همان زبان در دو ستون
    // پهن‌تر می‌نشیند تا پزشک از هر پلتفرمی همین صفحه را داشته باشد.
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 pt-4 pb-[42px] md:max-w-5xl md:px-[26px] md:pt-[22px]">
      <header className="flex items-center justify-between gap-4 px-[20px] md:px-0">
        <div className="min-w-0">
          {/* طرح روز هفته را می‌نویسد و سال را نه — «امروز» است، نه یک تاریخ بایگانی */}
          <p className="truncate text-[12.5px] text-muted-foreground">
            {formatJalali(new Date(), "EEEE d MMMM")}
          </p>
          <h1 className="mt-[3px] font-heading text-[25px] font-medium">روزِ من</h1>
        </div>
        {/* روی موبایل این صفحه پوسته ندارد، پس آواتار تنها راه خروج است (طرح
            خودش آواتار دارد، پس عنصر تازه‌ای اضافه نشده). روی دسکتاپ سایدبار
            همین کار را می‌کند و آواتارِ گوشهٔ خالی فقط شلوغی است */}
        <div className="flex flex-none items-center gap-2">
          {/* «معرفی به منشی» جای دومش این‌جاست (تصمیم مالک، `v1.34`): تکنسین
              روزش را از این صفحه می‌گذراند، نه از تقویم نوبت‌ها — و لحظه‌ای که
              می‌فهمد مراجع خدمتِ لاینِ دیگری هم می‌خواهد وسطِ همین کار است. */}
          {session.role === "line" && <ReferralDialog />}
          <Link
            href="/"
            aria-label="بازگشت به داشبورد"
            className="flex size-[44px] flex-none items-center justify-center rounded-full bg-primary/15 text-[14px] font-medium text-accent-foreground transition-opacity hover:opacity-85 md:hidden"
          >
            {doctor?.slice(0, 1) ?? "و"}
          </Link>
        </div>
      </header>

      <div className="flex gap-[9px] px-[20px] md:gap-[16px] md:px-0">
        <Stat label="نوبت امروز" value={toPersianDigits(String(rows.length))} />
        <Stat label="مانده" value={toPersianDigits(String(remaining.length))} />
        <Stat label="پایان کار" value={toPersianDigits(lastEnd(rows) ?? "—")} />
      </div>

      {/* موبایل: یک ستون پشت‌سرهم. دسکتاپ: کارت جاری راست، فهرست بعدی چپ */}
      <div className="flex flex-col gap-[11px] px-[20px] md:grid md:grid-cols-[minmax(0,1fr)_380px] md:items-start md:gap-[16px] md:px-0">
        <section className="flex flex-col gap-[11px]">
          {current ? (
            <>
            <Divider now>همین حالا</Divider>
            {/* کارت جاری: ستون زمان، خط عمودی، بلوک بیمار — بعد چیپ‌ها، بعد دو دکمه */}
            <article className="flex flex-col gap-[12px] rounded-[18px] border border-primary bg-card px-[17px] py-[16px]">
              <div className="flex items-start gap-[12px]">
                <div className="flex-none text-center">
                  <div dir="ltr" className="text-[16px] font-semibold tabular-nums">
                    {toPersianDigits(formatTehranTime(current.startsAt))}
                  </div>
                  <div className="mt-[2px] text-[10.5px] whitespace-nowrap text-muted-foreground">
                    {durationMin(current)}
                  </div>
                </div>
                <span className="h-[34px] w-px flex-none bg-border" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[16px] font-medium">
                    {current.patient?.name ?? "رزرو"}
                  </div>
                  <div className="mt-[3px] truncate text-[12px] text-secondary-foreground">
                    {current.service.name}
                  </div>
                </div>
              </div>

              {/* طرح اینجا چیپ‌های سابقهٔ بالینی دارد؛ آن داده در نمای روز نیست،
                  پس فقط چیزی که واقعاً می‌دانیم نشان داده می‌شود */}
              <div className="flex flex-wrap gap-[7px]">
                {/* در طرح، چیپ اولِ کارت جاری کهربایی است و دومی خنثی — همان
                    جفت `status-booked` و زمینهٔ صفحه. «در صف» هنوز شروع نشده،
                    پس کهربایی؛ «در ویزیت» در جریان است، پس رنگ اصلی */}
                <span
                  className={`rounded-[8px] px-[10px] py-[5px] text-[11px] font-medium ${
                    current.status === "in_visit"
                      ? "bg-accent text-accent-foreground"
                      : "bg-status-booked-bg text-status-booked-fg"
                  }`}
                >
                  {current.status === "in_visit" ? "در ویزیت" : "در صف"}
                </span>
                {doctor && (
                  <span className="rounded-[8px] bg-background px-[10px] py-[5px] text-[11px] text-secondary-foreground">
                    {doctor}
                  </span>
                )}
              </div>

              {/* هدف لمسی ۴۴ پیکسل (`README §2 Turn 9`) */}
              <div className="flex gap-[8px]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={start}
                  className="h-[44px] flex-1 rounded-[12px] bg-primary text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/85 disabled:opacity-50"
                >
                  {current.status === "in_visit" ? "ادامهٔ ویزیت" : "شروع درمان"}
                </button>
                {current.patient && (
                  <Link
                    href={`/patients/${current.patient.id}`}
                    className="flex h-[44px] flex-none items-center rounded-[12px] border px-[15px] text-[13px] text-secondary-foreground transition-colors hover:bg-surface-hover"
                  >
                    پرونده
                  </Link>
                )}
              </div>
            </article>
            </>
          ) : (
            <div className="rounded-[18px] border border-dashed p-8 text-center text-[12px] text-muted-foreground">
              {/* `current` فقط با `arrived`/`in_visit` پر می‌شود. تا وقتی پذیرش
                  کسی را «رسیده» نکرده، این جمله در کنار «نوبت امروز ۲» و
                  فهرستِ «بعد از این» می‌نشست و صفحه خودش را نقض می‌کرد */}
              {remaining.length > 0
                ? "هنوز کسی وارد نشده — پذیرش که مراجع را بفرستد، اینجا باز می‌شود"
                : "امروز نوبتی در انتظار شما نیست"}
            </div>
          )}
        </section>

        {upcoming.length > 0 && (
          <section className="flex flex-col gap-[11px]">
            <Divider>بعد از این</Divider>
            {upcoming.map((row) => (
              // زدن روی ردیف، همان مراجع را در صفحهٔ ویزیت باز می‌کند
              <Link
                key={row.id}
                href={visitHref(row.id, row.startsAt)}
                // نوبت گذشته یا دیرشده کم‌رنگ‌تر است (`README §2 Turn 9`)
                className={`flex items-center gap-[12px] rounded-2xl border bg-card px-[16px] py-[14px] transition-colors hover:border-primary/50 ${
                  now !== null && Date.parse(row.startsAt) < now ? "opacity-[.72]" : ""
                }`}
              >
                <div className="flex-none text-center">
                  <div dir="ltr" className="text-[15px] font-semibold tabular-nums">
                    {toPersianDigits(formatTehranTime(row.startsAt))}
                  </div>
                  <div className="mt-[2px] text-[10.5px] whitespace-nowrap text-muted-foreground">
                    {durationMin(row)}
                  </div>
                </div>
                <span className="h-[30px] w-px flex-none bg-border" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14.5px] font-medium">
                    {row.patient?.name ?? "رزرو"}
                  </div>
                  <div className="mt-[3px] truncate text-[11.5px] text-secondary-foreground">
                    {row.service.name}
                  </div>
                </div>
              </Link>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}
