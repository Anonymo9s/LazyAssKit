"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BellRing, ChevronRight, ChevronLeft, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { useCan } from "@/components/session-context"
import {
  EmptyState,
  ListCard,
  ListRow,
  PageHeader,
  Skeleton,
  StatusPill,
  type PillTone,
} from "@/components/design-bits"
import {
  formatJalali,
  formatJalaliLong,
  formatTehranTime,
  saturdayOf,
  tehranInstant,
  tehranNow,
  tehranTimeOfDay,
  toIsoDateOnly,
} from "@/lib/date"
import { reminderCallDay, reminderCallDayLabel } from "@/lib/appointment"
import { toPersianDigits } from "@/lib/digits"
import { smsKindLabelFa } from "@/lib/sms-kinds"
import { staffFacingSmsError } from "@/lib/sms-policy"
import {
  daysUntil,
  isClosedRecallState,
  MARKETING_MAX,
  MARKETING_PAGE,
  RECALL_PRIORITY_RANK,
  RECALL_KIND_LABEL,
  RECALL_LEAD_DAYS,
  RECALL_STATE_LABEL,
  recallWorkBucket,
  recallDueLabel,
  recallStateLabel,
  type RecallContactOutcome,
  type RecallEventKind,
  type RecallKind,
  type RecallPriority,
  type RecallState,
  type RecallWorkBucket,
} from "@/lib/recall"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  RecallFilters,
  RECALL_FILTER_INCLUDE_CLOSED,
  type RecallFiltersValue,
  type RecallFilterOption,
} from "./recall-filters"
import { SmsSendConfirmation } from "@/components/sms-send-confirmation"
import { ReceptionContactDialog, ReceptionConvertDialog } from "./reception-convert-dialog"
import { recallSmsBadgeLabel, type RecallSmsStatus } from "@/lib/recall-sms-badge"

type RecallRow = {
  id: string
  patientId: string
  patientName: string
  patientCode: string
  patientPhone: string | null
  serviceName: string | null
  serviceId: string | null
  originLineName: string | null
  kind: RecallKind
  dueDate: string
  state: RecallState
  priority: RecallPriority
  originLineId: string | null
  assigneeId: string | null
  assigneeName: string | null
  lastEventKind: RecallEventKind | null
  lastOutcome: RecallContactOutcome | null
  lastEventAt: string | null
  canWrite: boolean
  resolution: string | null
  smsStatus: RecallSmsStatus | null
  smsSentAt: string | null
}
/** ردیف بلوک «نزدیک» — همان ردیف، بدون فیلدهایی که آنجا نشان داده نمی‌شوند */
type UpcomingRow = Pick<
  RecallRow,
  | "id"
  | "patientId"
  | "patientName"
  | "patientPhone"
  | "patientCode"
  | "serviceName"
  | "serviceId"
  | "originLineName"
  | "kind"
  | "dueDate"
  | "state"
  | "priority"
  | "originLineId"
  | "assigneeId"
  | "assigneeName"
  | "lastEventKind"
  | "lastOutcome"
  | "lastEventAt"
  | "canWrite"
  | "smsStatus"
  | "smsSentAt"
>
type ActionableRecall = Pick<
  RecallRow,
  | "id"
  | "patientId"
  | "serviceId"
  | "patientName"
  | "dueDate"
  | "state"
  | "priority"
  | "canWrite"
  | "originLineId"
  | "assigneeId"
>

/**
 * «تماس‌های در انتظار» — هرکسی که باید زنگ بخورد.
 *
 * عنوانش از `v1.28` دیگر «تماس‌های بازاریابی» نیست: از وقتی نقشِ `line` هم
 * می‌تواند معرفی ثبت کند، این صف دو منبع دارد — شمارهٔ کمپین که فروش داده، و
 * معرفیِ تکنسین که مراجعش خدمتِ لاینِ دیگری می‌خواهد. «بازاریابی» نیمی از
 * محتوا را انکار می‌کرد. هر ردیف نامِ لاینِ مقصدش را هم نشان می‌دهد.
 *
 * کلمهٔ «سرنخ» عمداً هیچ‌جای این بخش نیست (تصمیم مالک ۲۰۲۶-۰۸-۱۵): منشی
 * **مصرف‌کننده** است نه ثبت‌کننده، و دو مفهومِ «مراجع» و «سرنخ» روی یک میز
 * گیج‌کننده است. آنچه می‌بیند یک نام و شماره و یادداشت است و دکمه‌اش می‌گوید
 * «پرونده بساز» — همان کاری که هر روز می‌کند.
 */
type MarketingRow = {
  id: string
  name: string
  phone: string | null
  note: string | null
  status: "new" | "contacted" | "consulted"
  campaignName: string | null
  /** معرفیِ لاین کمپین ندارد — منشی باید بداند نوبت برای کدام لاین است */
  lineName: string | null
}

const MARKETING_TONE: Record<MarketingRow["status"], PillTone> = {
  new: "amber",
  contacted: "blue",
  consulted: "blue",
}
const MARKETING_LABEL: Record<MarketingRow["status"], string> = {
  new: "زنگ نخورده",
  contacted: "تماس گرفته شد",
  consulted: "مشاوره گرفته",
}

const STATE_TONE: Record<RecallState, PillTone> = {
  open: "amber",
  snoozed: "blue",
  booked: "green",
  dismissed: "gray",
}

const EVENT_LABEL: Record<RecallEventKind, string> = {
  call: "تماس",
  sms: "پیامک",
  whatsapp: "واتساپ",
  result: "نتیجه",
}

const OUTCOME_LABEL: Record<RecallContactOutcome, string> = {
  answered: "پاسخ داد",
  no_answer: "پاسخ نداد",
  switched_off: "خاموش بود",
  wrong_number: "شماره اشتباه بود",
  callback: "تماس مجدد",
  booked: "نوبت گرفت",
  dismissed: "منصرف شد",
}

const CONTACT_FORM_OUTCOMES: RecallContactOutcome[] = [
  "answered",
  "no_answer",
  "switched_off",
  "wrong_number",
  "callback",
  "booked",
  "dismissed",
]

// «ثبت واتساپ» حذف شد (تصمیم مالک ۲۰۲۶-۰۹-۳۰)
const ACTIONS: { kind: RecallEventKind; label: string }[] = [{ kind: "sms", label: "ثبت پیامک" }]

const EMPTY_FILTERS: RecallFiltersValue = {
  q: "", kind: "", state: "", ownerLineId: "", serviceId: "", assigneeId: "",
}

const appointmentHref = (row: Pick<RecallRow, "id" | "patientId" | "serviceId">) => {
  const params = new URLSearchParams({ patient: row.patientId, recall: row.id })
  if (row.serviceId) params.set("service", row.serviceId)
  return `/appointments?${params}`
}

const WORK_BUCKETS: ReadonlyArray<{
  key: RecallWorkBucket
  label: string
  hint: string
  tone: PillTone
}> = [
  { key: "overdue", label: "عقب‌افتاده", hint: "سررسید گذشته", tone: "red" },
  { key: "today", label: "امروز", hint: "سررسید امروز", tone: "amber" },
  { key: "next", label: "۷ روز آینده", hint: "برای تماس آماده شود", tone: "green" },
  { key: "waiting", label: "منتظر نتیجه", hint: "تماس یا پیام انجام شده", tone: "blue" },
]

export default function RecallsPage() {
  const router = useRouter()
  const canReport = useCan("management")
  const [weekStart, setWeekStart] = React.useState(() => saturdayOf(tehranNow()))
  const [filters, setFilters] = React.useState<RecallFiltersValue>(EMPTY_FILTERS)
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [filterOptions, setFilterOptions] = React.useState<{
    ownerLines: RecallFilterOption[]; services: RecallFilterOption[]; assignees: RecallFilterOption[]
  }>({ ownerLines: [], services: [], assignees: [] })
  const [rows, setRows] = React.useState<RecallRow[]>([])
  // «نزدیک» مستقل از هفتهٔ انتخاب‌شده است — کارِ امروزِ منشی، نه تقویم
  const [upcoming, setUpcoming] = React.useState<UpcomingRow[]>([])
  const [upcomingTotal, setUpcomingTotal] = React.useState(0)
  const [marketing, setMarketing] = React.useState<MarketingRow[]>([])
  const [marketingTotal, setMarketingTotal] = React.useState(0)
  const [marketingLimit, setMarketingLimit] = React.useState(MARKETING_PAGE)
  const [leadDays, setLeadDays] = React.useState(RECALL_LEAD_DAYS)
  const [contacting, setContacting] = React.useState<ActionableRecall | null>(null)
  /** «تعویق به تاریخ دلخواه» (۲۰۲۶-۰۹-۳۰) — فقط ستون «منتظر نتیجه» */
  const [snoozing, setSnoozing] = React.useState<ActionableRecall | null>(null)
  const [receptionContact, setReceptionContact] = React.useState<MarketingRow | null>(null)
  const [receptionConvert, setReceptionConvert] = React.useState<MarketingRow | null>(null)
  const [total, setTotal] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const [lastSuccessfulFetchAt, setLastSuccessfulFetchAt] = React.useState<Date | null>(null)
  const [fetchError, setFetchError] = React.useState<string | null>(null)
  // مجموعه، نه یک رشته: با یک شیارِ مشترک کلیک روی ردیفِ `A` و بعد `B` باعث
  // می‌شد پایانِ `A` دکمه‌های `B` را وسطِ پرواز دوباره فعال کند — و «تماس شد»
  // دوبار زده می‌شد و رویدادِ تکراری می‌ساخت
  const [busy, setBusy] = React.useState<ReadonlySet<string>>(() => new Set())
  // شمارنده نسخه — پاسخ دیرآمدهٔ هفتهٔ قبلی نباید روی هفتهٔ فعلی بنشیند
  const fetchSeq = React.useRef(0)

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(filters.q.trim()), 300)
    return () => clearTimeout(timer)
  }, [filters.q])

  /** شیارِ هر ردیف جداست؛ ردیفِ درگیر همهٔ دکمه‌هایش قفل می‌شود، بقیه آزادند */
  const setRowBusy = (id: string, on: boolean) =>
    setBusy((s) => {
      const next = new Set(s)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  // setLoading(true) اینجا نیست (setState همزمان در effect ممنوع) — هندلرهای رویداد ست می‌کنند
  //
  // ⚠️ **زنجیره برگردانده می‌شود.** بدون `return`، عبارتِ `then(reload)` در
  // هندلرها بی‌درنگ تمام می‌شد و `finally` دکمه را باز می‌کرد در حالی که
  // `GET /recalls` هنوز در پرواز بود — یعنی همان رویدادِ تکراری، این‌بار از
  // کلیکِ دوبارهٔ **همان** ردیف. تفکیکِ `Set` فقط حالتِ دو ردیفِ متفاوت را بست
  const reload = React.useCallback(() => {
    const seq = ++fetchSeq.current
    const params = new URLSearchParams({
      week: toIsoDateOnly(weekStart),
      pageSize: "100",
      marketingLimit: String(marketingLimit),
    })
    if (debouncedQuery) params.set("q", debouncedQuery)
    for (const [key, value] of Object.entries({
      kind: filters.kind, ownerLineId: filters.ownerLineId,
      serviceId: filters.serviceId, assigneeId: filters.assigneeId,
    })) {
      if (value) params.set(key, value)
    }
    // Empty → weekly open/snoozed default. «همه (شامل بسته‌شده)» → includeClosed.
    if (filters.state === RECALL_FILTER_INCLUDE_CLOSED) {
      params.set("includeClosed", "1")
    } else if (filters.state) {
      params.set("state", filters.state)
    }
    return apiFetch<{
      rows: RecallRow[]
      total: number
      upcoming: UpcomingRow[]
      upcomingTotal: number
      filterOptions: typeof filterOptions
      marketing: MarketingRow[]
      marketingTotal: number
      leadDays: number
    }>(`/api/v1/recalls?${params}`)
      .then((d) => {
        if (seq !== fetchSeq.current) return
        setRows(d.rows)
        setTotal(d.total)
        setUpcoming(d.upcoming)
        setUpcomingTotal(d.upcomingTotal)
        setFilterOptions(d.filterOptions)
        setMarketing(d.marketing)
        setMarketingTotal(d.marketingTotal)
        setLeadDays(d.leadDays)
        setLastSuccessfulFetchAt(new Date())
        setFetchError(null)
      })
      .catch((e: Error) => {
        if (seq !== fetchSeq.current) return
        setFetchError(e.message)
        toast.error(e.message)
      })
      .finally(() => {
        if (seq === fetchSeq.current) setLoading(false)
      })
  }, [weekStart, debouncedQuery, filters.kind, filters.state, filters.ownerLineId, filters.serviceId, filters.assigneeId, marketingLimit])

  React.useEffect(() => {
    reload()
  }, [reload])

  const shiftWeek = (days: number) => {
    setLoading(true)
    setWeekStart((w) => new Date(w.getFullYear(), w.getMonth(), w.getDate() + days))
  }

  const refresh = () => {
    setLoading(true)
    reload()
  }

  const addEvent = (row: ActionableRecall, kind: RecallEventKind) => {
    setRowBusy(row.id, true)
    apiFetch(`/api/v1/recalls/${row.id}/events`, { method: "POST", body: { kind } })
      .then(reload)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setRowBusy(row.id, false))
  }

  /** «تعویق یک ماهه» (۲۰۲۶-۰۹-۳۰): سررسید سی روز جلو می‌رود و ردیف تا آن روز از میز می‌رود */
  const snoozeMonth = (row: ActionableRecall) => {
    setRowBusy(row.id, true)
    apiFetch(`/api/v1/recalls/${row.id}`, { method: "PATCH", body: { days: 30 } })
      .then(() => {
        toast.success("تا یک ماه دیگر موکول شد")
        return reload()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setRowBusy(row.id, false))
  }

  /** «تماس گرفتم» — رویدادِ تماس. خودِ سرور وضعیت را از «زنگ نخورده» جلو می‌برد */
  const markCalled = (row: MarketingRow) => {
    setReceptionContact(row)
  }

  /**
   * «پرونده بساز و نوبت بده» — یک دکمه، دو کار، چون کارِ منشی یکی است.
   *
   * ⚠️ **از این راه برو، نه از فرمِ عادیِ پرونده.** فرمِ عادی هم درست کار می‌کند
   * (`openLeadByPhone` همان سرنخ را می‌بندد) ولی این‌جا اسم و شماره از قبل پر
   * است و یک تایپِ دوباره کمتر می‌شود.
   */
  const bookFromMarketing = (row: MarketingRow) => {
    setReceptionConvert(row)
  }

  const actionsLocked = Boolean(fetchError)

  const recallActions = (row: ActionableRecall, bucket?: RecallWorkBucket) => (
    <div className="flex flex-wrap gap-1">
      {isClosedRecallState(row.state) ? (
        <span className="px-2 py-1 text-[11px] text-muted-foreground">بسته شده</span>
      ) : !row.canWrite ? (
        <span className="px-2 py-1 text-[11px] text-muted-foreground">فقط مشاهده</span>
      ) : (
        <>
          <Button size="sm" disabled={actionsLocked || busy.has(row.id)} onClick={() => setContacting(row)}>
            ثبت نتیجه تماس
          </Button>
          {bucket === "waiting" && (
            <Button
              variant="outline"
              size="sm"
              disabled={actionsLocked || busy.has(row.id)}
              onClick={() => snoozeMonth(row)}
            >
              تعویق یک ماهه
            </Button>
          )}
          {bucket === "waiting" && (
            <Button variant="outline" size="sm" disabled={actionsLocked || busy.has(row.id)} onClick={() => setSnoozing(row)}>
              تعویق تا تاریخ…
            </Button>
          )}
          {actionsLocked ? (
            <Button variant="outline" size="sm" disabled>
              ثبت نوبت
            </Button>
          ) : (
            <Button variant="outline" size="sm" asChild>
              <Link href={appointmentHref(row)}>ثبت نوبت</Link>
            </Button>
          )}
          {ACTIONS.map((action) => (
            <Button
              key={action.kind}
              variant="outline"
              size="sm"
              disabled={actionsLocked || busy.has(row.id)}
              onClick={() => addEvent(row, action.kind)}
            >
              {action.label}
            </Button>
          ))}
        </>
      )}
    </div>
  )

  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6)
  const workbench = React.useMemo(() => {
    const grouped: Record<RecallWorkBucket, UpcomingRow[]> = {
      overdue: [],
      today: [],
      next: [],
      waiting: [],
    }
    const now = new Date()
    for (const row of upcoming) {
      const bucket = recallWorkBucket(
        row.state,
        row.lastEventKind,
        daysUntil(row.dueDate, now),
        leadDays,
      )
      if (bucket) grouped[bucket].push(row)
    }
    for (const rows of Object.values(grouped)) {
      rows.sort(
        (a, b) =>
          RECALL_PRIORITY_RANK[a.priority] - RECALL_PRIORITY_RANK[b.priority] ||
          Date.parse(a.dueDate) - Date.parse(b.dueDate) || a.id.localeCompare(b.id),
      )
    }
    return grouped
  }, [leadDays, upcoming])
  const workbenchIds = new Set(WORK_BUCKETS.flatMap(({ key }) => workbench[key].map(({ id }) => id)))
  const weeklyRows = rows
    .filter(({ id }) => !workbenchIds.has(id))
    .sort(
      (a, b) =>
        RECALL_PRIORITY_RANK[a.priority] - RECALL_PRIORITY_RANK[b.priority] ||
        Date.parse(a.dueDate) - Date.parse(b.dueDate) || a.id.localeCompare(b.id),
    )

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow={`${formatJalali(weekStart, "d MMMM")} تا ${formatJalaliLong(weekEnd)}`}
        title="پیگیری‌ها"
      >
        {canReport && <Button asChild variant="outline"><Link href="/recalls/report">گزارش مدیریت</Link></Button>}
        <Button variant="outline" size="icon" onClick={() => shiftWeek(-7)} aria-label="هفته قبل">
          <ChevronRight className="size-4" />
        </Button>
        <Button variant="outline" size="icon" onClick={() => shiftWeek(7)} aria-label="هفته بعد">
          <ChevronLeft className="size-4" />
        </Button>
        <Button variant="outline" size="icon" onClick={refresh} disabled={loading} aria-label="تازه‌سازی فهرست">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">

      <RecallFilters
        filters={filters}
        ownerLines={filterOptions.ownerLines}
        services={filterOptions.services}
        assignees={filterOptions.assignees}
        pending={loading}
        onChange={setFilters}
        onReset={() => setFilters({ ...EMPTY_FILTERS })}
      />
      <p className="text-[11px] text-muted-foreground">
        فیلترها فقط روی پیگیری بیماران و بررسی هفتگی اعمال می‌شوند. بررسی هفتگی
        پیش‌فرض باز و موکول است؛ برای دیدن بسته‌شده‌ها «همه (شامل بسته‌شده)» را
        بزنید. ترتیب: اولویت، سپس سررسید.
      </p>
      {fetchError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive" role="alert">
          <p>
            به‌روزرسانی ناموفق بود: {fetchError}
            {lastSuccessfulFetchAt ? " فهرست پایین آخرین دریافت موفق را نشان می‌دهد." : " هنوز دادهٔ موفقی دریافت نشده است."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={loading}>
            تلاش دوباره
          </Button>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground" role="status">
          {loading
            ? "در حال دریافت تازه‌ترین فهرست…"
            : lastSuccessfulFetchAt
              ? `آخرین دریافت موفق: ${toPersianDigits(formatJalali(lastSuccessfulFetchAt))} ساعت ${toPersianDigits(formatTehranTime(lastSuccessfulFetchAt))}`
              : "هنوز داده‌ای دریافت نشده است."}
        </p>
      )}

      <section aria-labelledby="patient-follow-ups-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="patient-follow-ups-title" className="text-[14px] font-medium">
              پیگیری بیماران
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              میز کار امروز و {toPersianDigits(String(leadDays))} روز آینده
            </p>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {toPersianDigits(String(upcomingTotal))} مورد باز
          </span>
        </div>
        {upcomingTotal > upcoming.length && (
          <p className="mb-3 text-[11px] text-muted-foreground" role="status">
            {`نمایش ${toPersianDigits(String(upcoming.length))} مورد از ${toPersianDigits(String(upcomingTotal))}؛ برای دیدن موارد دیگر فیلترها را محدود کنید.`}
          </p>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          {WORK_BUCKETS.map(({ key, label, hint, tone }) => (
            <section
              key={key}
              aria-labelledby={`recall-bucket-${key}`}
              className="overflow-hidden rounded-2xl border bg-card"
            >
              <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                <div>
                  <h3 id={`recall-bucket-${key}`} className="text-[13px] font-medium">
                    {label}
                  </h3>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">{hint}</p>
                </div>
                <StatusPill tone={tone}>
                  {toPersianDigits(String(workbench[key].length))}
                </StatusPill>
              </div>
              {workbench[key].length === 0 ? (
                <p className="px-4 py-6 text-center text-[11.5px] text-muted-foreground">
                  موردی نیست
                </p>
              ) : (
                <ListCard>
                  {workbench[key].map((row) => {
                    const left = daysUntil(row.dueDate, new Date())
                    return (
                      <div key={row.id}>
                        <ListRow
                          initial={row.patientName.slice(0, 1)}
                          stack
                          title={
                            <Link href={`/patients/${row.patientId}`} className="hover:underline">
                              {row.patientName}
                              <span className="mx-1 text-[11px] text-muted-foreground">·</span>
                              <span dir="ltr" className="text-[11px] text-muted-foreground">
                                {row.patientCode}
                              </span>
                            </Link>
                          }
                          subtitle={
                            <>
                              <span dir="ltr">{row.patientPhone ?? "—"}</span>
                              {` · ${row.serviceName ?? RECALL_KIND_LABEL[row.kind]}`}
                              {row.originLineName ? ` · لاین مالک: ${row.originLineName}` : ""}
                              {row.lastEventKind ? ` · آخرین اقدام: ${EVENT_LABEL[row.lastEventKind]}` : ""}
                              {row.lastOutcome ? ` (${OUTCOME_LABEL[row.lastOutcome]})` : ""}
                              {row.assigneeName ? ` · مسئول: ${row.assigneeName}` : ""}
                              {` · ${recallDueLabel(row.kind, left)}`}
                            </>
                          }
                        >
                          <StatusPill tone={STATE_TONE[row.state]}>
                            {RECALL_STATE_LABEL[row.state]}
                          </StatusPill>
                          {(() => {
                            const smsBadge = recallSmsBadgeLabel(row.smsStatus, row.smsSentAt)
                            if (!smsBadge) return null
                            const tone: PillTone =
                              row.smsStatus === "sent"
                                ? "green"
                                : row.smsStatus === "failed"
                                  ? "red"
                                  : "amber"
                            return <StatusPill tone={tone}>{smsBadge}</StatusPill>
                          })()}
                        </ListRow>
                        <div className="flex flex-wrap items-center gap-2 px-4 pb-3.5 sm:ps-[4.5rem]">
                          {recallActions(row, key)}
                          <RecallHistory key={row.lastEventAt ?? "none"} recallId={row.id} />
                        </div>
                      </div>
                    )
                  })}
                </ListCard>
              )}
            </section>
          ))}
        </div>
      </section>

      {/* یادآوری نوبت فقط روی /flow — اینجا تکرار نمی‌شود (موج ۲۰۲۶-۱۱-۱۴) */}

      {/* شماره‌هایی که فروش داده — کارِ تماسِ امروزِ منشی. بالای تقویمِ هفته
          می‌نشیند چون تازه‌ترین کار است و پایینِ صفحه دیده نمی‌شد */}
      {marketing.length > 0 && (
        <section className="overflow-hidden rounded-2xl border bg-card">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-[18px] py-[15px]">
            <div>
              <h2 className="text-[13.5px] font-medium">تماس‌های پذیرش</h2>
              <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                شماره‌های سپرده‌شده برای تماس و ثبت نوبت
              </p>
            </div>
            <span className="text-[11px] text-muted-foreground">
              {marketingTotal > marketing.length
                ? `${toPersianDigits(String(marketing.length))} از ${toPersianDigits(String(marketingTotal))} نفر`
                : `${toPersianDigits(String(marketing.length))} نفر`}
            </span>
          </div>
          <ListCard>
            {marketing.map((row) => (
              <ListRow
                key={row.id}
                initial={row.name.slice(0, 1)}
                title={row.name}
                subtitle={
                  <>
                    <span dir="ltr">{row.phone ?? "—"}</span>
                    {row.campaignName ? ` · ${row.campaignName}` : ""}
                    {row.lineName ? ` · ${row.lineName}` : ""}
                    {row.note ? ` · ${row.note}` : ""}
                  </>
                }
              >
                <StatusPill tone={MARKETING_TONE[row.status]}>
                  {MARKETING_LABEL[row.status]}
                </StatusPill>
                <div className="flex flex-wrap gap-1">
                  {row.status === "new" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actionsLocked || busy.has(row.id)}
                      onClick={() => markCalled(row)}
                    >
                      تماس گرفتم
                    </Button>
                  )}
                  <Button size="sm" disabled={actionsLocked || busy.has(row.id)} onClick={() => bookFromMarketing(row)}>
                    پرونده بساز و نوبت بده
                  </Button>
                </div>
              </ListRow>
            ))}
          </ListCard>
          {/* حالتِ «در راه» مشتق است نه یک `state` تازه: تا وقتی ردیف‌های
              رسیده به سقفِ خواسته‌شده نرسیده‌اند، درخواست هنوز در پرواز است */}
          {marketingTotal > marketing.length && (
            <div className="border-t px-[18px] py-[13px]">
              {marketingLimit < MARKETING_MAX ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={marketing.length < marketingLimit}
                  onClick={() => setMarketingLimit((n) => Math.min(n + MARKETING_PAGE, MARKETING_MAX))}
                >
                  {toPersianDigits(String(MARKETING_PAGE))} تای بعدی
                </Button>
              ) : (
                // بدونِ این جمله، دکمه سرِ سقف بی‌صدا ناپدید می‌شد و صف
                // «تمام‌شده» به نظر می‌رسید
                <p className="text-center text-[11.5px] text-muted-foreground">
                  بیشترین چیزی که یکجا نشان داده می‌شود {toPersianDigits(String(MARKETING_MAX))} نفر
                  است — این‌ها را که تمام کنی بقیه می‌آیند
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <div>
        <h2 className="text-[14px] font-medium">بررسی هفتگی</h2>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          موارد خارج از میز کار در هفتهٔ انتخاب‌شده
          {filters.state === RECALL_FILTER_INCLUDE_CLOSED
            ? " (شامل بسته‌شده)"
            : filters.state
              ? ""
              : " — فقط باز و موکول"}
        </p>
      </div>


      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : weeklyRows.length === 0 ? (
        <div className="rounded-2xl border bg-card">
          <EmptyState icon={BellRing}>مورد دیگری در این هفته نیست</EmptyState>
        </div>
      ) : (
        // ردیف‌های کارتی به‌جای جدول: در موبایل ستون‌های جدول له می‌شدند
        <ListCard>
          {weeklyRows.map((row) => (
            <div key={row.id}>
              <ListRow
                initial={row.patientName.slice(0, 1)}
                stack
                title={
                  <Link href={`/patients/${row.patientId}`} className="hover:underline">
                    {row.patientName}
                    <span className="mx-1 text-[11px] text-muted-foreground">·</span>
                    <span dir="ltr" className="text-[11px] text-muted-foreground">
                      {row.patientCode}
                    </span>
                  </Link>
                }
                subtitle={
                  <>
                    <span dir="ltr">{row.patientPhone ?? "—"}</span>
                    {/* پیگیریِ `rebook` خدمت ندارد — نوعش را می‌گوید تا ردیف گنگ نماند */}
                    {row.serviceName
                      ? ` · ${row.serviceName}`
                      : row.kind === "rebook"
                        ? ` · ${RECALL_KIND_LABEL.rebook}`
                        : ""}
                    {row.lastEventKind ? ` · آخرین اقدام: ${EVENT_LABEL[row.lastEventKind]}` : ""}
                    {row.lastOutcome ? ` (${OUTCOME_LABEL[row.lastOutcome]})` : ""}
                    {row.assigneeName ? ` · مسئول: ${row.assigneeName}` : ""}
                    {row.originLineName ? ` · لاین مالک: ${row.originLineName}` : ""}
                  </>
                }
              >
                <StatusPill tone={STATE_TONE[row.state]}>
                  {recallStateLabel(row.state, row.resolution)}
                </StatusPill>
                {(() => {
                  const smsBadge = recallSmsBadgeLabel(row.smsStatus, row.smsSentAt)
                  if (!smsBadge) return null
                  const tone: PillTone =
                    row.smsStatus === "sent"
                      ? "green"
                      : row.smsStatus === "failed"
                        ? "red"
                        : "amber"
                  return <StatusPill tone={tone}>{smsBadge}</StatusPill>
                })()}
                <span className="shrink-0 text-[11.5px] text-muted-foreground">
                  سررسید {formatJalali(row.dueDate)}
                </span>
              </ListRow>
              <div className="flex flex-wrap items-center gap-2 px-4 pb-3.5 sm:ps-[4.5rem]">
                {recallActions(row)}
                <RecallHistory key={row.lastEventAt ?? "none"} recallId={row.id} />
              </div>
            </div>
          ))}
        </ListCard>
      )}
      {total > rows.length && (
        <p className="text-center text-sm text-muted-foreground">
          نمایش {toPersianDigits(String(rows.length))} از {toPersianDigits(String(total))} —
          با جست‌وجو و فیلترها محدودتر کنید
        </p>
      )}
      <SmsQueueSection />
      {receptionContact ? (
        <ReceptionContactDialog key={receptionContact.id} lead={receptionContact}
          onClose={() => setReceptionContact(null)} onSaved={reload} />
      ) : null}
      {receptionConvert ? (
        <ReceptionConvertDialog key={receptionConvert.id} lead={receptionConvert}
          onClose={() => setReceptionConvert(null)}
          onConverted={(patientId) => {
            setReceptionConvert(null)
            reload()
            router.push(`/appointments?patient=${patientId}`)
          }} />
      ) : null}
      {snoozing ? (
        <SnoozeUntilDialog
          key={snoozing.id}
          row={snoozing}
          onClose={() => setSnoozing(null)}
          onSaved={() => {
            setSnoozing(null)
            reload()
          }}
        />
      ) : null}
      {contacting ? (
        <ContactResultDialog
          key={contacting.id}
          row={contacting}
          onClose={() => setContacting(null)}
          onSaved={() => {
            setContacting(null)
            reload()
          }}
        />
      ) : null}
    </div>
    </div>
  )
}

/** تعویق تا تاریخ دلخواه — ساعت ۹ صبح تهرانِ همان روز سررسید تازه می‌شود */
function SnoozeUntilDialog({
  row,
  onClose,
  onSaved,
}: {
  row: ActionableRecall
  onClose: () => void
  onSaved: () => void
}) {
  const [date, setDate] = React.useState<Date | null>(null)
  const [saving, setSaving] = React.useState(false)
  const submit = async () => {
    if (!date) return toast.error("تاریخ را انتخاب کنید")
    const next = tehranInstant(date, "09:00")
    if (!next) return toast.error("تاریخ نامعتبر است")
    if (next.getTime() <= Date.now()) return toast.error("تاریخ باید در آینده باشد")
    setSaving(true)
    try {
      await apiFetch(`/api/v1/recalls/${row.id}`, {
        method: "PATCH",
        body: { nextContactAt: next.toISOString() },
      })
      toast.success(`تا ${formatJalali(next)} موکول شد`)
      onSaved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-sm" dir="rtl" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>تعویق تا تاریخ دلخواه</DialogTitle>
          <DialogDescription>{`پیگیری ${row.patientName} · سررسید فعلی ${formatJalali(row.dueDate)}`}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="recall-snooze-date">تاریخ برگشت به میز</Label>
          <JalaliDatePicker id="recall-snooze-date" value={date} onChange={setDate} placeholder="انتخاب تاریخ شمسی" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>بستن</Button>
          <Button onClick={submit} disabled={saving || !date}>{saving ? "در حال ثبت…" : "موکول کن"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ContactResultDialog({
  row,
  onClose,
  onSaved,
}: {
  row: ActionableRecall
  onClose: () => void
  onSaved: () => void
}) {
  const router = useRouter()
  const [outcome, setOutcome] = React.useState<RecallContactOutcome>("answered")
  const [note, setNote] = React.useState("")
  const [nextDate, setNextDate] = React.useState<Date | null>(null)
  const [nextTime, setNextTime] = React.useState(() =>
    tehranTimeOfDay(new Date(Date.now() + 86_400_000)),
  )

  const [saving, setSaving] = React.useState(false)

  const chooseOutcome = (value: RecallContactOutcome) => {
    setOutcome(value)
    if (value === "callback" && !nextDate) {
      setNextDate(tehranNow(new Date(Date.now() + 86_400_000)))
    }
  }

  const submit = async () => {
    if (saving) return
    if (outcome === "booked") {
      onClose()
      router.push(appointmentHref(row))
      return
    }
    if (outcome === "dismissed") {
      if (!note.trim()) return toast.error("دلیل انصراف را بنویسید")
      setSaving(true)
      try {
        await apiFetch(`/api/v1/recalls/${row.id}/resolve`, {
          method: "POST",
          body: { state: "dismissed", resolution: note.trim() },
        })
        toast.success("انصراف ثبت شد")
        onSaved()
      } catch (error) {
        toast.error((error as Error).message)
      } finally {
        setSaving(false)
      }
      return
    }
    let nextContactAt: string | undefined
    if (outcome === "callback") {
      if (!nextDate) return toast.error("تاریخ تماس بعدی را انتخاب کنید")
      const next = tehranInstant(nextDate, nextTime)
      if (!next) return toast.error("ساعت تماس بعدی نامعتبر است")
      if (next.getTime() <= Date.now()) return toast.error("زمان تماس بعدی باید در آینده باشد")
      nextContactAt = next.toISOString()
    }

    setSaving(true)
    try {
      await apiFetch(`/api/v1/recalls/${row.id}/events`, {
        method: "POST",
        body: {
          kind: "call",
          outcome,
          note: note.trim() || undefined,
          // تماس‌گیرنده را سرور همان کاربرِ ثبت‌کننده می‌گذارد (۲۰۲۶-۰۹-۳۰)
          nextContactAt,
        },
      })
      toast.success("نتیجه تماس ثبت شد")
      onSaved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setSaving(false)
    }
  }


  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-lg" dir="rtl" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>ثبت نتیجه تماس</DialogTitle>
          <DialogDescription>{`پیگیری ${row.patientName}`}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="recall-outcome">نتیجه تماس</Label>
            <Select value={outcome} disabled={saving} onValueChange={(value) => chooseOutcome(value as RecallContactOutcome)}>
              <SelectTrigger id="recall-outcome">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTACT_FORM_OUTCOMES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {OUTCOME_LABEL[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {outcome === "booked" ? (
            <p className="rounded-xl bg-muted px-3 py-2.5 text-sm text-muted-foreground">
              وضعیت «نوبت گرفت» فقط بعد از ثبت نوبت واقعی ذخیره می‌شود.
            </p>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor="recall-note">
                {outcome === "dismissed" ? "دلیل انصراف" : "یادداشت تماس"}
              </Label>
              <Textarea
                id="recall-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={2000}
                placeholder={outcome === "dismissed" ? "دلیل انصراف را بنویسید" : "اختیاری"}
              />
            </div>
          )}

          {outcome === "callback" && (
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <div className="grid gap-2">
                <Label htmlFor="recall-next-date">تاریخ تماس بعدی</Label>
                <JalaliDatePicker
                  id="recall-next-date"
                  value={nextDate}
                  onChange={setNextDate}
                  placeholder="انتخاب تاریخ شمسی"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="recall-next-time">ساعت</Label>
                <Input
                  id="recall-next-time"
                  type="time"
                  dir="ltr"
                  value={nextTime}
                  onChange={(event) => setNextTime(event.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {outcome === "dismissed" && <p className="text-sm text-destructive">
          با تأیید، پیگیری {row.patientName} بسته می‌شود و دلیل انصراف در سابقه می‌ماند.
        </p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            بستن
          </Button>
          <Button onClick={submit} disabled={saving || (outcome === "dismissed" && !note.trim())}
            variant={outcome === "dismissed" ? "destructive" : "default"}>
            {saving ? "در حال ثبت…" : outcome === "booked" ? "رفتن به ثبت نوبت" : outcome === "dismissed" ? "تأیید انصراف و بستن پیگیری" : "ثبت نتیجه"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type RecallEventRow = {
  id: string
  kind: RecallEventKind
  outcome: RecallContactOutcome | null
  note: string | null
  nextContactAt: string | null
  assigneeName: string | null
  createdByName: string | null
  createdAt: string
}

function RecallHistory({ recallId }: { recallId: string }) {
  const [open, setOpen] = React.useState(false)
  const [loaded, setLoaded] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [rows, setRows] = React.useState<RecallEventRow[]>([])

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (!next || loaded) return
    setLoading(true)
    apiFetch<RecallEventRow[]>(`/api/v1/recalls/${recallId}/events`)
      .then((events) => {
        setRows(events)
        setLoaded(true)
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setLoading(false))
  }

  return (
    <div className="w-full">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={toggle}
        className="text-muted-foreground"
      >
        تاریخچه اقدامات
      </Button>
      {open && (
        <div className="mt-2 rounded-xl bg-muted/60 px-3 py-2.5">
          {loading ? (
            <Skeleton className="h-9" />
          ) : rows.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">هنوز اقدامی ثبت نشده است</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((event) => (
                <li key={event.id} className="text-[11px] text-muted-foreground">
                  <span className="font-medium text-foreground">{EVENT_LABEL[event.kind]}</span>
                  {event.outcome ? ` · ${OUTCOME_LABEL[event.outcome]}` : ""}
                  {` · ${event.createdByName ?? "سیستم"} · ${formatJalali(event.createdAt)} ساعت ${toPersianDigits(formatTehranTime(event.createdAt))}`}
                  {event.assigneeName ? ` · مسئول: ${event.assigneeName}` : ""}
                  {event.nextContactAt ? (
                    <p className="mt-1 text-foreground">
                      تماس بعدی: {formatJalali(event.nextContactAt)} ساعت {formatTehranTime(event.nextContactAt)}
                    </p>
                  ) : null}
                  {event.note ? <p className="mt-1 text-foreground">{event.note}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

type OutboxStatus = "queued" | "sending" | "sent" | "failed"
type OutboxRow = {
  id: string
  kind:
    | "appointment_reminder"
    | "payment_receipt"
    | "recall"
    | "manual"
    | "campaign"
    | "survey"
    | "waitlist_offer"
    | "appointment_cancelled"
    | "appointment_rescheduled"
    | "booking_confirmation"
  toPhone: string
  body: string
  createdAt: string
  status: OutboxStatus
  error: string | null
  sentAt: string | null
}
const OUTBOX_STATUS_LABEL: Record<OutboxStatus, string> = {
  queued: "در صف", sending: "در حال ارسال", sent: "ارسال‌شده", failed: "ناموفق",
}
/**
 * صف پیامک (v1.31) — کنار پیگیری‌ها چون هر دو کارِ روزانهٔ همین میزند.
 * فقط مدیریت و منشی (همان فهرستِ نقشِ مسیرهای `sms/`). جزئیات هر ردیف برای
 * تشخیص دستیِ خطا می‌ماند؛ ارسال تنها از تأیید توکن‌دار می‌گذرد.
 */
function SmsQueueSection() {
  const allowed = useCan("management", "secretary")
  const [rows, setRows] = React.useState<OutboxRow[]>([])
  const [pending, setPending] = React.useState(false)
  const [status, setStatus] = React.useState<OutboxStatus>("queued")
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const requestSeq = React.useRef(0)

  const load = React.useCallback(() => {
    const seq = ++requestSeq.current
    setLoading(true)
    setLoadError(null)
    apiFetch<OutboxRow[]>(`/api/v1/sms/outbox?status=${status}`)
      .then((nextRows) => {
        if (seq === requestSeq.current) setRows(nextRows)
      })
      .catch((error: Error) => {
        if (seq === requestSeq.current) setLoadError(error.message)
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false)
      })
  }, [status])

  React.useEffect(() => {
    if (!allowed) return
    const timer = window.setTimeout(load, 0)
    return () => {
      window.clearTimeout(timer)
      requestSeq.current += 1
    }
  }, [allowed, load])

  if (!allowed) return null

  /**
   * صف‌کردن پیامک پیگیری‌های سررسیده. اجرای دوباره بی‌اثر است — ایندکس یکتای
   * `sms_outbox` جلوی ردیف تکراری را می‌گیرد، پس دوبار زدن ضرری ندارد.
   */
  const enqueueRecalls = () => {
    setPending(true)
    apiFetch<{ queued: number; candidates: number }>("/api/v1/sms/enqueue-recalls", {
      method: "POST",
      body: {},
    })
      .then((r) => {
        toast.success(
          r.candidates === 0
            ? "پیگیری سررسیده‌ای برای پیامک نیست"
            : `${toPersianDigits(String(r.queued))} پیامک پیگیری صف شد (${toPersianDigits(String(r.candidates))} پیگیری)`,
        )
        load()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setPending(false))
  }

  /** صف یادآوری — همان روزِ `reminderCallDay` (پنج‌شنبه→شنبه). */
  const enqueueReminders = () => {
    setPending(true)
    const day = reminderCallDay()
    const label = reminderCallDayLabel()
    apiFetch<{ queued: number; candidates: number; disabled?: boolean }>(
      `/api/v1/sms/enqueue-reminders?day=${encodeURIComponent(day)}`,
      { method: "POST", body: {} },
    )
      .then((r) => {
        if (r.disabled) {
          toast.message("یادآوری پیامکی در تنظیمات خاموش است")
        } else if (r.candidates === 0) {
          toast.success(`نوبتی برای یادآوری ${label} نیست`)
        } else {
          toast.success(
            `${toPersianDigits(String(r.queued))} یادآوری صف شد (${toPersianDigits(String(r.candidates))} نوبت)`,
          )
        }
        load()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setPending(false))
  }

  const copy = (row: OutboxRow) => {
    navigator.clipboard
      .writeText(`${row.toPhone}\n${row.body}`)
      .then(() => toast.success("شماره و متن کپی شد"))
      .catch(() => toast.error("کپی نشد"))
  }

  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-[17px] py-[15px]">
        <div>
          <div className="text-[13.5px] font-medium">پیامک‌ها</div>
          <p className="mt-[2px] text-[11px] text-muted-foreground">
            صف ارسال عملیاتی · حداکثر {toPersianDigits("50")} پیام در هر تأیید ارسال می‌شود
          </p>
        </div>
        {/* در موبایل دکمه‌های کنار هم له می‌شدند؛ تمام‌عرض و زیر هم */}
        <div className="flex gap-2 max-md:w-full max-md:flex-col">
          <Button variant="outline" size="sm" asChild>
            <Link href="/flow">یادآوری‌های امروز</Link>
          </Button>
          <Button variant="outline" size="sm" disabled={pending} onClick={enqueueReminders}>
            صف یادآوری {reminderCallDayLabel()}
          </Button>
          <Button variant="outline" size="sm" disabled={pending} onClick={enqueueRecalls}>
            صف‌کردن پیامک پیگیری
          </Button>
          <SmsSendConfirmation
            scope="operational"
            disabled={pending || loading || !!loadError || status !== "queued" || rows.length === 0}
            onSent={load}
            label="تأیید ارسال صف"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-1 border-t px-[17px] py-2">
        {(Object.keys(OUTBOX_STATUS_LABEL) as OutboxStatus[]).map((value) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={status === value ? "accent" : "ghost"}
            disabled={loading}
            onClick={() => { if (value !== status) { setRows([]); setLoading(true); setStatus(value) } }}
          >
            {OUTBOX_STATUS_LABEL[value]}
          </Button>
        ))}
      </div>
      {loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-[17px] py-3 text-xs text-destructive" role="alert">
          <span>خواندن صف ناموفق بود: {loadError}</span>
          <Button type="button" size="sm" variant="outline" onClick={load} disabled={loading}>تلاش دوباره</Button>
        </div>
      ) : null}
      {rows.length === 100 ? (
        <p className="border-t px-[17px] py-2 text-[11px] text-muted-foreground">
          حداکثر {toPersianDigits("100")} ردیف از این وضعیت نمایش داده می‌شود.
        </p>
      ) : null}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-[7px] px-[17px] pb-[17px]">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-x-[12px] gap-y-[4px] rounded-[12px] bg-muted px-[13px] py-[10px]"
            >
              <span className="flex-none rounded-full bg-primary/12 px-[9px] py-[3px] text-[10.5px] font-medium text-accent-foreground">
                {smsKindLabelFa(row.kind)}
              </span>
              <span dir="ltr" className="flex-none text-[12px] font-medium tabular-nums">{row.toPhone}</span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{row.body}</span>
              <span className="text-[11px] text-muted-foreground">{OUTBOX_STATUS_LABEL[row.status]}</span>
              {row.sentAt ? <span className="text-[11px] text-muted-foreground">{toPersianDigits(formatTehranTime(row.sentAt))}</span> : null}
              {row.error ? (
                <span
                  className={
                    row.status === "queued"
                      ? "w-full text-[11px] text-amber-800 dark:text-amber-100"
                      : "w-full text-[11px] text-destructive"
                  }
                >
                  {staffFacingSmsError(row.error)}
                </span>
              ) : null}
              <Button variant="ghost" size="sm" className="h-[28px] text-[11px]" onClick={() => copy(row)}>
                کپی
              </Button>
              {row.status === "failed" ? (
                <SmsSendConfirmation scope="operational" mode="retry" ids={[row.id]} onSent={load} label="ارسال دوباره" disabled={loading || !!loadError} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
