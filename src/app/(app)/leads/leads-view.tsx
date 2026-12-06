"use client"

// فهرست سرنخ‌ها — از `v1.24` «کسانی که هنوز زنگشان نزده‌ایم».
//
// نسخهٔ قبل پنج فیلتر داشت (وضعیت، منبع، کمپین، صاحب، جست‌وجو) و ستونِ سررسید.
// آن‌ها فرضِ یک تیم فروش را داشتند که هر روز روی قیف کار می‌کند؛ کلینیک ندارد.
// صاحب و سررسید و قیف رفتند. آنچه ماند دو سؤالِ واقعی است: «از کدام کمپین» و
// «از کجا آمده».
//
// خودِ زنگ‌زدن کارِ **منشی** است و در «پیگیری‌ها» انجام می‌شود؛ این صفحه برای
// فروش است که ببیند فهرستش چقدر مانده.
//
// زبان بصری از کارت `2a` می‌آید ولی با `ListCard`/`ListRow`ِ مشترک، نه کپیِ تازه.
import * as React from "react"
import Link from "next/link"
import { ArrowRight, Check, UserSearch } from "lucide-react"

import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useCan } from "@/components/session-context"
import { cn } from "@/lib/utils"
import { EmptyState, ListCard, ListRow, PageHeader, Skeleton, StatusPill } from "@/components/design-bits"
import { toCsv } from "@/lib/csv"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { LeadDialog, LeadIntakeDialog, type LeadRef } from "../marketing/lead-dialog"
import { SOURCE_LABEL, STATUS_META, type LeadSource, type LeadStatus } from "../marketing/lead-labels"

type LeadRow = {
  id: string
  name: string
  phone: string | null
  source: LeadSource
  status: LeadStatus
  serviceName: string | null
  forReception: boolean
  // سه ستونِ زیر روی صفحه رندر نمی‌شوند ولی `GET /leads` از قبل می‌فرستدشان
  // (`leadListColumns`) و خروجی CSV بدونشان فهرستِ بی‌زمینه است
  campaignName: string | null
  ownerName: string | null
  createdAt: string
}

/** «همه» در `Select`ِ `Radix` نمی‌تواند رشتهٔ خالی باشد */
const ALL = "all"
/** `open` را خودِ `GET /leads` می‌فهمد: سه وضعیتِ باز با هم */
const OPEN = "open"
const PAGE_SIZE = 20
/** سقفِ صفحه در `parsePaging` — بیشتر از این را خودِ سرور کوتاه می‌کند */
const EXPORT_PAGE = 100
/**
 * سقفِ خروجی. فهرستِ روی صفحه ۲۰ ردیف است و خروجیِ ۲۰ ردیفی از فهرستِ هزارتایی
 * به‌درد نمی‌خورد، پس خروجی همان **فیلترِ فعلی** را ورق می‌زند نه صفحهٔ جاری را.
 * سقف هست تا یک فیلترِ باز، ده‌ها درخواست پشت‌سرهم نسازد؛ بریدگی به کاربر
 * گفته می‌شود.
 */
const EXPORT_MAX = 1000

export function LeadsView() {
  const canExport = useCan("management")
  const [query, setQuery] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  // پیش‌فرضِ صفحه «هنوز زنگ نخورده» است، نه همه: فهرستِ کارِ باقی‌مانده همان
  // چیزی است که فروش باز می‌کند تا ببیند
  const [scope, setScope] = React.useState(OPEN)
  const [source, setSource] = React.useState(ALL)
  const [campaign, setCampaign] = React.useState(ALL)
  const [page, setPage] = React.useState(1)
  const [rows, setRows] = React.useState<LeadRow[]>([])
  const [total, setTotal] = React.useState(0)
  /** پرس‌وجویی که ردیف‌های حاضر مالِ آن‌اند — «کهنه» از همین مشتق می‌شود */
  const [loaded, setLoaded] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const [dialogLead, setDialogLead] = React.useState<LeadRef | null>(null)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [campaigns, setCampaigns] = React.useState<{ id: string; name: string }[]>([])
  /** شناسه‌های تیک‌خوردهٔ همین صفحه — با هر پاسخِ تازه خالی می‌شود */
  const [picked, setPicked] = React.useState<string[]>([])
  const [lostReason, setLostReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    // ریست صفحه هم داخل همان debounce — دو `setState` هم‌زمان در `effect` ممنوع
    const t = setTimeout(() => {
      setDebouncedQuery(query)
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  // کمپین‌ها هم فیلتر را پر می‌کنند هم فرمِ افزودن شماره
  React.useEffect(() => {
    let dropped = false
    apiFetch<{ rows: { id: string; name: string }[] }>("/api/v1/campaigns?pageSize=100")
      .then((c) => !dropped && setCampaigns(c.rows))
      .catch(() => {})
    return () => {
      dropped = true
    }
  }, [])

  const search = React.useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (debouncedQuery) params.set("q", debouncedQuery)
    if (scope !== ALL) params.set("status", scope)
    if (source !== ALL) params.set("source", source)
    if (campaign !== ALL) params.set("campaign", campaign)
    return params.toString()
  }, [campaign, debouncedQuery, page, scope, source])

  React.useEffect(() => {
    // بدون این پرچم، پاسخِ کندترِ فیلترِ قبلی روی پاسخِ تازه می‌نشیند و کاربر
    // «اینستاگرام» را می‌بیند با ردیف‌های «همهٔ منبع‌ها»
    let dropped = false
    apiFetch<{ rows: LeadRow[]; total: number }>(`/api/v1/leads?${search}`)
      .then(({ rows, total }) => {
        if (dropped) return
        setRows(rows)
        setTotal(total)
        setLoaded(search)
        setError(null)
        // ردیف‌ها عوض شده‌اند؛ تیکِ مانده از فیلترِ قبلی روی ردیفی است که دیگر
        // دیده نمی‌شود و «سرد کردن» را کور می‌کند
        setPicked([])
      })
      .catch((e: Error) => !dropped && setError(e.message))
    return () => {
      dropped = true
    }
  }, [search, retry])

  /**
   * تیکِ «بسپار به منشی» — خوش‌بینانه: ردیف همان لحظه عوض می‌شود و اگر سرور رد
   * کرد برمی‌گردد. صفِ منشی فقط همین‌ها را نشان می‌دهد، بقیه کارِ خودِ فروش است.
   */
  const handOff = React.useCallback(async (lead: LeadRow, next: boolean) => {
    setRows((prev) => prev.map((r) => (r.id === lead.id ? { ...r, forReception: next } : r)))
    try {
      await apiFetch(`/api/v1/leads/${lead.id}`, {
        method: "PATCH",
        body: { forReception: next },
      })
      toast.success(next ? "به پیگیریِ منشی سپرده شد" : "از پیگیریِ منشی برداشته شد")
    } catch (e) {
      setRows((prev) => prev.map((r) => (r.id === lead.id ? { ...r, forReception: !next } : r)))
      toast.error((e as Error).message)
    }
  }, [])

  /**
   * خروجی CSV از **همان فیلتری** که روی صفحه است — نه مسیر تازه: الگوی صندوق
   * (`cash-view`) همین است و مسیرهای `reports/*` با توکن گارد شده‌اند و از
   * نشستِ مرورگر `401` می‌دهند.
   *
   * `BOM` لازم است وگرنه اکسل فارسی را mojibake باز می‌کند — همان قاعدهٔ
   * `csvResponse` سمت سرور.
   */
  async function exportCsv() {
    if (!canExport) return
    setBusy(true)
    try {
      const params = new URLSearchParams(search)
      params.set("pageSize", String(EXPORT_PAGE))
      const all: LeadRow[] = []
      let matched = 0
      for (let p = 1; p <= EXPORT_MAX / EXPORT_PAGE; p++) {
        params.set("page", String(p))
        const r = await apiFetch<{ rows: LeadRow[]; total: number }>(`/api/v1/leads?${params}`)
        all.push(...r.rows)
        matched = r.total
        // `rows.length < EXPORT_PAGE` هم لازم است: اگر بین دو درخواست ردیفی
        // حذف یا سرد شود، `total` هیچ‌وقت به دست نمی‌آید و حلقه بی‌جا می‌چرخد
        if (all.length >= r.total || r.rows.length < EXPORT_PAGE) break
      }
      const csv = toCsv([
        ["نام", "تلفن", "منبع", "وضعیت", "کمپین", "خدمت", "کارشناس", "به منشی سپرده", "تاریخ ثبت"],
        ...all.map((r) => [
          r.name,
          r.phone ?? "",
          SOURCE_LABEL[r.source],
          STATUS_META[r.status].label,
          r.campaignName ?? "",
          r.serviceName ?? "",
          r.ownerName ?? "",
          r.forReception ? "بله" : "خیر",
          formatJalali(r.createdAt),
        ]),
      ])
      const url = URL.createObjectURL(
        new Blob([String.fromCharCode(0xfeff) + csv], { type: "text/csv;charset=utf-8" }),
      )
      const a = document.createElement("a")
      a.href = url
      a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      // بریدگی باید گفته شود، وگرنه کاربر فایلِ هزارتایی را کلِ فهرست می‌خواند
      if (all.length < matched) {
        toast.warning(
          `${toPersianDigits(String(all.length))} از ${toPersianDigits(String(matched))} شماره در فایل آمد — فیلتر را تنگ‌تر کنید`,
        )
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * سرد کردنِ گروهی — تنها کارِ گروهیِ این صفحه.
   *
   * مسیرِ گروهی ساخته نشد: `PATCH /leads/:id` از قبل همین کار را می‌کند (و
   * رویدادِ «تغییر وضعیت» و `audit` را هم می‌نویسد)، پس حلقه با گزارشِ پیشرفت
   * ارزان‌تر از یک مسیرِ تازه با گاردِ نقشِ تازه است. پشت‌سرهم و نه موازی: صد
   * درخواستِ هم‌زمان روی یک استخرِ اتصال چیزی جز `500` نمی‌سازد.
   *
   * دلیل **یکی** برای همه است — همان چیزی که در واقعیت اتفاق می‌افتد
   * («لیستِ کمپین اسفند جواب نداد»). سرور برای `lost` دلیل می‌خواهد و رابط هم
   * تا پرشدنِ کادر دکمه را باز نمی‌کند.
   */
  async function loseSelected() {
    const reason = lostReason.trim()
    const ids = picked
    setBusy(true)
    const id = toast.loading(`۰ از ${toPersianDigits(String(ids.length))}`)
    let ok = 0
    let failed = 0
    for (const leadId of ids) {
      try {
        await apiFetch(`/api/v1/leads/${leadId}`, {
          method: "PATCH",
          body: { status: "lost", lostReason: reason },
        })
        ok++
      } catch {
        // یک ردیفِ ناموفق (مثلاً سرنخی که همین حالا تبدیل شده) نباید بقیه را
        // متوقف کند؛ شمارشش در پیام پایانی می‌آید
        failed++
      }
      toast.loading(
        `${toPersianDigits(String(ok + failed))} از ${toPersianDigits(String(ids.length))}`,
        { id },
      )
    }
    if (failed) {
      toast.error(
        `${toPersianDigits(String(ok))} سرد شد، ${toPersianDigits(String(failed))} ناموفق`,
        { id },
      )
    } else {
      toast.success(`${toPersianDigits(String(ok))} شماره سرد شد`, { id })
    }
    setBusy(false)
    setLostReason("")
    setPicked([])
    setRetry((n) => n + 1)
  }

  /** هر تعویض فیلتر باید از صفحهٔ یک شروع شود، وگرنه فهرستِ کوتاه خالی می‌ماند */
  const pick = (set: (v: string) => void) => (v: string) => {
    set(v)
    setPage(1)
  }
  // تا پاسخِ **همین** پرس‌وجو نرسیده، ردیف‌های روی صفحه مالِ فیلترِ قبلی‌اند
  const stale = loaded !== search
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // سرنخِ تبدیل‌شده را سرور برای تغییر وضعیت **رد** می‌کند (قفلِ انتساب) و سرنخِ
  // سرد از قبل سرد است؛ هیچ‌کدام تیک نمی‌گیرند
  const selectable = rows.filter((r) => r.status !== "won" && r.status !== "lost")

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow={
          total
            ? `${toPersianDigits(String(total))} ${scope === OPEN ? "در انتظار تماس" : "شماره"}`
            : undefined
        }
        title="فهرست تماس"
      >
        {/* این صفحه از ۲۰۲۶-۰۸-۲۲ تبِ منو ندارد و فقط از بازاریابی باز می‌شود،
            پس راهِ برگشتش باید روی خودش باشد */}
        <Button asChild variant="ghost" className="h-[38px] rounded-[10px] px-3 text-[13px]">
          <Link href="/marketing">
            <ArrowRight className="size-[15px]" aria-hidden />
            بازاریابی
          </Link>
        </Button>
        {canExport && <Button
          type="button"
          variant="outline"
          className="h-[38px] rounded-[10px] px-4 text-[13px]"
          disabled={busy || stale || total === 0}
          onClick={exportCsv}
        >
          خروجی CSV
        </Button>}
        <LeadIntakeDialog campaigns={campaigns} onSaved={() => setRetry((n) => n + 1)} />
      </PageHeader>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Input
            placeholder="جست‌وجوی نام یا تلفن"
            aria-label="جست‌وجوی شماره"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="sm:w-[240px]"
          />
          {/* روی گوشی سه فیلتر دو-ستونی می‌شوند وگرنه سه سطر می‌گیرند و فهرست را
              از صفحهٔ اول بیرون می‌برند. `sm:contents` روی دسکتاپ همان‌ها را
              دوباره عضوِ نوارِ افقی می‌کند */}
          <div className="grid grid-cols-2 gap-2 sm:contents">
            <Select value={scope} onValueChange={pick(setScope)}>
              {/* بدون `aria-label`، صفحه‌خوان فقط مقدار را می‌خواند: «اینستاگرام»
                  بدونِ اینکه بگوید فیلترِ کدام ستون است */}
              <SelectTrigger aria-label="فیلتر وضعیت" className="sm:w-[168px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OPEN}>در انتظار تماس</SelectItem>
                <SelectItem value={ALL}>همه</SelectItem>
              </SelectContent>
            </Select>
            <Select value={source} onValueChange={pick(setSource)}>
              <SelectTrigger aria-label="فیلتر منبع" className="sm:w-[152px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>همهٔ منبع‌ها</SelectItem>
                {Object.entries(SOURCE_LABEL).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={campaign} onValueChange={pick(setCampaign)}>
              <SelectTrigger aria-label="فیلتر کمپین" className="sm:w-[184px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>همهٔ کمپین‌ها</SelectItem>
                {campaigns.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* نوارِ کارِ گروهی — بالای فهرست و فقط وقتی چیزی برای انتخاب هست.
            روی صفحهٔ کهنه پنهان می‌شود: تیک روی ردیفی که دارد عوض می‌شود، سرنخِ
            اشتباه را سرد می‌کند */}
        {!stale && selectable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-3">
            <label className="flex flex-none items-center gap-2 text-[12.5px] text-secondary-foreground">
              <input
                type="checkbox"
                className="size-4 flex-none accent-primary"
                checked={picked.length === selectable.length}
                onChange={(e) => setPicked(e.target.checked ? selectable.map((r) => r.id) : [])}
              />
              {picked.length ? `${toPersianDigits(String(picked.length))} انتخاب شد` : "انتخاب همه"}
            </label>
            {picked.length > 0 && (
              <>
                <Input
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  placeholder="دلیل سرد شدن — برای همهٔ انتخاب‌شده‌ها یکی"
                  aria-label="دلیل سرد شدن"
                  className="h-9 min-w-[200px] flex-1 sm:max-w-[300px]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !lostReason.trim()}
                  onClick={loseSelected}
                >
                  سرد شده
                </Button>
              </>
            )}
          </div>
        )}

        {error !== null && stale ? (
          // خطا نباید شبیه «چیزی نیست» دیده شود: کاربر `403` یا قطعیِ شبکه را
          // «داده‌ای وجود ندارد» می‌خواند و توست هم رفته است
          <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center">
            <p className="text-[13.5px] font-medium">فهرست بارگذاری نشد</p>
            <p className="max-w-md text-[12px] text-muted-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null)
                setRetry((n) => n + 1)
              }}
            >
              تلاش دوباره
            </Button>
          </div>
        ) : stale ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-2xl border bg-card">
            <EmptyState icon={UserSearch}>
              {scope === OPEN ? "همهٔ شماره‌ها زنگ خورده‌اند" : "شماره‌ای با این فیلترها نیست"}
            </EmptyState>
          </div>
        ) : (
          <ListCard>
            {rows.map((lead) => {
              const meta = STATUS_META[lead.status]
              const open = lead.status !== "won" && lead.status !== "lost"
              return (
                <ListRow
                  key={lead.id}
                  action={
                    <span className="flex items-center gap-2.5">
                      {open && (
                        <input
                          type="checkbox"
                          className="size-4 flex-none accent-primary"
                          aria-label={`انتخاب ${lead.name}`}
                          checked={picked.includes(lead.id)}
                          onChange={(e) =>
                            setPicked((prev) =>
                              e.target.checked
                                ? [...prev, lead.id]
                                : prev.filter((id) => id !== lead.id),
                            )
                          }
                        />
                      )}
                      <ReceptionToggle lead={lead} onToggled={handOff} />
                    </span>
                  }
                  onClick={() => {
                    setDialogLead(lead)
                    setDialogOpen(true)
                  }}
                  initial={lead.name.slice(0, 1)}
                  title={lead.name}
                  /*
                    خط زیرین روی گوشی کوتاه‌تر است: ستونِ تلفن آن‌جا جا نمی‌شود و
                    به همین خط می‌آید، پس خدمت باید جا باز کند — وگرنه بریده
                    می‌شود. خدمت در پانلِ سرنخ هست.
                  */
                  subtitle={
                    <>
                      <span className="sm:hidden" dir="ltr">
                        {lead.phone ?? "—"}
                      </span>
                      <span className="hidden sm:inline">
                        {SOURCE_LABEL[lead.source]}
                        {lead.serviceName ? ` · ${lead.serviceName}` : ""}
                      </span>
                    </>
                  }
                >
                  {lead.phone && (
                    <span
                      dir="ltr"
                      className="hidden text-[11.5px] tabular-nums text-muted-foreground sm:block"
                    >
                      {lead.phone}
                    </span>
                  )}
                  <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                </ListRow>
              )
            })}
          </ListCard>
        )}

        {/* شرط `page > 1` هم لازم است: اگر فیلتر یا تبدیل، `total` را زیر یک صفحه
            ببرد، نوار پنهان می‌شد و کاربر روی صفحهٔ خالیِ سه بی‌راهِ برگشت می‌ماند */}
        {!stale && (totalPages > 1 || page > 1) && (
          <div className="flex items-center justify-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              قبلی
            </Button>
            <span className="text-sm text-muted-foreground">
              {toPersianDigits(String(page))} از {toPersianDigits(String(totalPages))}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              بعدی
            </Button>
          </div>
        )}
      </div>

      <LeadDialog
        // `key` پانل را برای هر سرنخ از نو می‌سازد — مقداردهی اولیه بدون
        // `setState` داخل `effect`
        key={dialogLead?.id ?? "none"}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        lead={dialogLead}
        onSaved={() => setRetry((n) => n + 1)}
      />
    </div>
  )
}

/**
 * تیکِ سپردنِ سرنخ به منشی. **بیرونِ** دکمهٔ ردیف رندر می‌شود (`ListRow.action`)
 * چون خودِ ردیف یک `button` است و `button` تودرتو خطای `hydration` می‌دهد.
 */
function ReceptionToggle({
  lead,
  onToggled,
}: {
  lead: LeadRow
  onToggled: (lead: LeadRow, next: boolean) => void
}) {
  const on = lead.forReception
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`سپردن ${lead.name} به پیگیریِ منشی`}
      title={on ? "در پیگیریِ منشی است — برای برداشتن بزنید" : "بسپار به پیگیریِ منشی"}
      onClick={() => onToggled(lead, !on)}
      className={cn(
        "flex size-[28px] items-center justify-center rounded-[9px] border transition-colors",
        on
          ? "border-transparent bg-status-done/15 text-status-done-fg"
          : "border-border text-muted-foreground hover:bg-muted",
      )}
    >
      <Check className="size-[15px]" strokeWidth={2.25} />
    </button>
  )
}
