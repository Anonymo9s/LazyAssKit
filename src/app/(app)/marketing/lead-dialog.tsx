"use client"

// دو کارِ جدا روی سرنخ، دو کامپوننت جدا:
//
// - `LeadIntakeDialog` — ورودِ شماره. از `v1.24` **گروهی** حالتِ اصلی است:
//   بعد از هر کمپین یک لیست چسبانده می‌شود. حالتِ تکی برای پیامِ پیج مانده.
// - `LeadDialog` — پانلِ کار روی یک سرنخ موجود.
//
// فرمِ قدیمیِ ثبت هفت فیلد داشت (خدمت، صاحب، سررسید، وضعیت). مالک گفت آن فرم
// بی‌فایده است: کلینیک کارشناسِ تمام‌وقت ندارد که هر روز روی قیف کار کند. آنچه
// ماند همان چیزی است که فروش واقعاً می‌داند: شماره، از کجا، کدام کمپین، و یک
// یادداشت برای منشی.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Skeleton, StatusPill } from "@/components/design-bits"
import { formatJalali, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  EVENT_LABEL,
  SOURCE_LABEL,
  STATUS_META,
  type LeadEventKind,
  type LeadSource,
  type LeadStatus,
} from "./lead-labels"

export type LeadRef = {
  id: string
  name: string
  phone: string | null
  source: LeadSource
  status: LeadStatus
  serviceName: string | null
}

type Option = { id: string; name: string }

/** وضعیت‌هایی که رابط می‌تواند بنویسد — `won` فقط از راه «تبدیل به بیمار» */
const WRITABLE: LeadStatus[] = ["new", "contacted", "consulted", "lost"]

type BulkReport = {
  created: number
  parsed: number
  skippedPatient: number
  skippedOpen: number
  duplicate: number
  /** نمونه‌های بریده — شمارِ واقعی `invalidCount` است */
  invalid: string[]
  invalidCount: number
}

/** فقط سطرهایی که عددشان صفر نیست — گزارشِ پر از «۰ مورد» خوانده نمی‌شود */
function reportLines(r: BulkReport) {
  return [
    [r.skippedPatient, "شماره از قبل بیمار بود"],
    [r.skippedOpen, "شماره از قبل در فهرست تماس بود"],
    [r.duplicate, "شماره در همین فهرست تکراری بود"],
    [r.invalidCount, "خط شمارهٔ درستی نداشت"],
  ].filter(([n]) => (n as number) > 0) as [number, string][]
}

export function LeadIntakeDialog({
  campaigns,
  onSaved,
}: {
  campaigns: Option[]
  onSaved: () => void
}) {
  const [open, setOpen] = React.useState(false)
  const [bulk, setBulk] = React.useState(true)
  const [text, setText] = React.useState("")
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [source, setSource] = React.useState<LeadSource>("instagram")
  // `none` چون `SelectItem` مقدار خالی نمی‌پذیرد
  const [campaignId, setCampaignId] = React.useState("none")
  const [note, setNote] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [report, setReport] = React.useState<BulkReport | null>(null)

  const reset = () => {
    setText("")
    setName("")
    setPhone("")
    setNote("")
    setReport(null)
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    const shared = {
      source,
      campaignId: campaignId === "none" ? null : campaignId,
      note: note.trim() || null,
    }
    try {
      if (bulk) {
        const r = await apiFetch<BulkReport>("/api/v1/leads/bulk", {
          method: "POST",
          body: { ...shared, text },
        })
        // پنجره باز می‌ماند: گزارشِ «۳ نفر از قبل بیمار بودند» تنها جایی است
        // که این خبر داده می‌شود و بستنِ خودکار خفه‌اش می‌کرد
        setReport(r)
        setText("")
      } else {
        await apiFetch("/api/v1/leads", {
          method: "POST",
          body: { ...shared, name, phone: phone.trim() || null },
        })
        toast.success("به فهرست تماس اضافه شد")
        setOpen(false)
        reset()
      }
      onSaved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        if (!v) reset()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-[38px] rounded-[10px] px-4 text-[13px]">
          افزودن شماره
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>افزودن شماره به فهرست تماس</DialogTitle>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex gap-[4px] rounded-[12px] bg-muted p-[4px]">
            {[
              { key: true, label: "فهرست شماره‌ها" },
              { key: false, label: "یک شماره" },
            ].map((m) => (
              <button
                key={String(m.key)}
                type="button"
                aria-pressed={bulk === m.key}
                onClick={() => {
                  setBulk(m.key)
                  setReport(null)
                }}
                className={`flex-1 rounded-[9px] px-[14px] py-[7px] text-[12px] transition-colors ${
                  bulk === m.key
                    ? "bg-card font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {bulk ? (
            <div className="space-y-1.5">
              <Label htmlFor="li-text">هر خط یک نفر</Label>
              {/*
                `unicode-bidi: plaintext` جهتِ **هر خط** را از اولین نویسهٔ
                خودش می‌گیرد: خطِ «علی رضایی, ۰۹۱۲…» راست‌به‌چپ می‌ماند و خطِ
                فقط-شماره چپ‌به‌راست. `dir="ltr"` روی کلِ کادر امتحان شد و
                نام‌های فارسی را جابه‌جا می‌کرد.
              */}
              <Textarea
                id="li-text"
                rows={7}
                required
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={"علی رضایی, 09121112233\n09121112244\nسارا احمدی 09121112255"}
                style={{ unicodeBidi: "plaintext" }}
                className="text-[12.5px]"
              />
              <p className="text-[11px] text-muted-foreground">
                نام و شماره در هر خط، با فاصله یا ویرگول. خطِ فقط-شماره هم قبول است.
                شماره‌ای که از قبل بیمار است یا در فهرست تماس هست، دوباره اضافه نمی‌شود.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="li-name">نام</Label>
                <Input id="li-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="li-phone">شماره تماس</Label>
                <Input
                  id="li-phone"
                  type="tel"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="li-source">از کجا آمده</Label>
              <Select value={source} onValueChange={(v) => setSource(v as LeadSource)}>
                <SelectTrigger id="li-source" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SOURCE_LABEL).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="li-campaign">کمپین</Label>
              <Select value={campaignId} onValueChange={setCampaignId}>
                <SelectTrigger id="li-campaign" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">بدون کمپین</SelectItem>
                  {campaigns.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="li-note">یادداشت برای منشی</Label>
            <Input
              id="li-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثلاً: برای لیزر وقت می‌خواهد"
            />
          </div>

          {report && (
            <div className="rounded-[12px] border bg-muted px-[14px] py-[12px] text-[12px]">
              <div className="font-medium">
                {toPersianDigits(String(report.created))} شماره به فهرست تماس اضافه شد
                {/* «از N خط» بود و دروغ می‌گفت: `parsed` فقط خط‌هایی است که
                    شماره داشتند، پس خطِ نامفهوم در مخرج نمی‌آمد */}
                <span className="text-muted-foreground">
                  {" "}
                  (از {toPersianDigits(String(report.parsed))} شمارهٔ خوانده‌شده)
                </span>
              </div>
              {reportLines(report).map(([n, label]) => (
                <div key={label} className="mt-[5px] text-muted-foreground">
                  {toPersianDigits(String(n))} {label}
                </div>
              ))}
              {report.invalid.length > 0 && (
                <ul className="mt-[7px] space-y-[3px] text-[11px] text-muted-foreground">
                  {report.invalid.slice(0, 5).map((line, i) => (
                    <li key={i} className="truncate">
                      {line}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : "افزودن"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function LeadDialog({
  open,
  onOpenChange,
  lead,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lead: LeadRef | null
  onSaved: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{lead?.name ?? ""}</DialogTitle>
        </DialogHeader>
        {lead && <LeadActions lead={lead} onOpenChange={onOpenChange} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}

type LeadEvent = {
  id: string
  kind: LeadEventKind
  note: string | null
  createdByName: string | null
  createdAt: string
}

/** پروندهٔ موجودِ همین شماره — از `GET /patients?q=…` */
type PatientMatch = { id: string; code: string; name: string; phone: string | null }

/** جزئیاتِ `GET /leads/:id` — همان چیزی که پانل بیش از فهرست لازم دارد */
type LeadDetail = {
  /** فروش موقع «سرد شده» اجباراً می‌نویسدش؛ فهرست این ستون را نمی‌فرستد */
  lostReason: string | null
  events: LeadEvent[]
}

/**
 * دفترِ پیگیری — همان ledger که `GET /leads/:id` برمی‌گرداند. تا این‌جا فقط
 * نوشته می‌شد و هیچ‌جا خوانده نمی‌شد؛ فروش «دوبار زنگ زدم، گفت شنبه» را ثبت
 * می‌کرد و راهی برای بازخواندنش نداشت. جدیدترین بالا، چون سؤال «آخرین بار چه
 * شد» است. هر بازشدنِ پانل از نو می‌گیرد (`Radix` محتوا را unmount می‌کند)،
 * پس بعد از هر ثبت هم تازه است.
 *
 * خودِ `fetch` بالاتر در `LeadActions` است: همان پاسخ، دلیلِ سرد شدن را هم
 * دارد و آن بالای پانل نشان داده می‌شود، نه اینجا.
 */
function LeadTimeline({ events, error }: { events: LeadEvent[] | null; error: string | null }) {
  if (error !== null) {
    return <p className="text-[12px] text-muted-foreground">دفترِ پیگیری بارگذاری نشد: {error}</p>
  }
  if (events === null) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    )
  }
  if (events.length === 0) {
    return <p className="text-[12px] text-muted-foreground">هنوز چیزی در دفتر ثبت نشده است</p>
  }
  return (
    <ul className="flex max-h-[220px] flex-col gap-[10px] overflow-y-auto rounded-[12px] border bg-muted px-[14px] py-[12px]">
      {[...events].reverse().map((e) => (
        <li key={e.id} className="text-[12px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{EVENT_LABEL[e.kind]}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {formatJalali(e.createdAt)} · {formatTehranTime(e.createdAt)}
            </span>
          </div>
          {e.note && <p className="mt-[2px] text-muted-foreground">{e.note}</p>}
          {e.createdByName && (
            <p className="mt-[2px] text-[11px] text-muted-foreground/80">{e.createdByName}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * کارِ روی سرنخ: ثبت تماس، جابه‌جایی وضعیت، و تبدیل به بیمار. تبدیل عمداً دکمهٔ
 * جدا و آخرین کار است — برگشت‌ناپذیر است و پروندهٔ بیمار می‌سازد.
 *
 * «تماس بعدی» در `v1.24` حذف شد: با رفتنِ کارتِ «امروز باید زنگ بزنی»، سررسید
 * دیگر هیچ فهرستی را نمی‌ساخت و فقط یک فیلدِ دیگر بود که کسی پرش نمی‌کرد.
 */
function LeadActions({
  lead,
  onOpenChange,
  onSaved,
}: {
  lead: LeadRef
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [kind, setKind] = React.useState<LeadEventKind>("call")
  const [note, setNote] = React.useState("")
  const [lostReason, setLostReason] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [detail, setDetail] = React.useState<LeadDetail | null>(null)
  const [detailError, setDetailError] = React.useState<string | null>(null)
  const [match, setMatch] = React.useState<PatientMatch | null>(null)
  const closed = lead.status === "won" || lead.status === "lost"

  React.useEffect(() => {
    let dropped = false
    apiFetch<LeadDetail>(`/api/v1/leads/${lead.id}`)
      .then((d) => !dropped && setDetail(d))
      .catch((e: Error) => !dropped && setDetailError(e.message))
    return () => {
      dropped = true
    }
  }, [lead.id])

  /**
   * پروندهٔ بیمارِ همین شماره، اگر هست — همان چیزی که `patientByPhone` سمت سرور
   * می‌بیند، این‌بار **قبل** از زدنِ دکمه.
   *
   * چرا از `GET /patients` و نه یک مسیر تازه: جست‌وجوی بیمار با شماره از قبل
   * هست و دیدش با `ownerScope` تنگ شده، یعنی دقیقاً همان چیزی برمی‌گردد که
   * گاردِ سرور هم می‌بیند. مقایسه **دقیق** است نه `ilike`: پاسخِ سرور تکه‌ای
   * هم برمی‌گرداند و «۰۹۱۲۱۱۱۲۲۳۳» نباید با «۰۹۱۲۱۱۱۲۲۳» یکی شمرده شود.
   * هر دو ستون از `storablePhone` گذشته‌اند، پس شکلشان یکی است.
   *
   * فقط برای سرنخِ باز: سرنخِ تبدیل‌شده پرونده‌اش را دارد و سرد هم تبدیل نمی‌شود.
   */
  React.useEffect(() => {
    if (closed || !lead.phone) return
    let dropped = false
    apiFetch<{ rows: PatientMatch[] }>(
      `/api/v1/patients?pageSize=5&q=${encodeURIComponent(lead.phone)}`,
    )
      .then((r) => !dropped && setMatch(r.rows.find((p) => p.phone === lead.phone) ?? null))
      // بی‌صدا: این فقط یک میان‌بر است و نبودش دکمهٔ «پرونده بساز» را نمی‌بندد
      .catch(() => {})
    return () => {
      dropped = true
    }
  }, [closed, lead.phone])

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setPending(true)
    try {
      await fn()
      toast.success(label)
      onOpenChange(false)
      onSaved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        <StatusPill tone={STATUS_META[lead.status].tone}>{STATUS_META[lead.status].label}</StatusPill>
        <span>{SOURCE_LABEL[lead.source]}</span>
        {lead.serviceName && <span>· {lead.serviceName}</span>}
        {lead.phone && (
          <span dir="ltr" className="tabular-nums">
            {lead.phone}
          </span>
        )}
      </div>

      {/* دلیلِ سرد شدن اجباری گرفته می‌شود ولی تا اینجا هیچ‌جا دیده نمی‌شد؛
          بدونش «چرا این را از دست دادیم» فقط در پایگاه داده می‌ماند */}
      {detail?.lostReason && (
        <p className="rounded-[12px] border bg-muted px-[14px] py-[10px] text-[12px]">
          <span className="text-muted-foreground">دلیل سرد شدن: </span>
          {detail.lostReason}
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="la-kind">ثبت در دفترِ پیگیری</Label>
        <div className="flex gap-2">
          <Select value={kind} onValueChange={(v) => setKind(v as LeadEventKind)}>
            <SelectTrigger id="la-kind" className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/* `status` را رابط نمی‌سازد؛ خودِ سرور موقع تغییر وضعیت می‌نویسد */}
              {Object.entries(EVENT_LABEL)
                .filter(([key]) => key !== "status")
                .map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="چه گفت؟"
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run("در دفتر ثبت شد", () =>
                apiFetch(`/api/v1/leads/${lead.id}/events`, {
                  method: "POST",
                  body: { kind, note: note.trim() || null },
                }),
              )
            }
          >
            ثبت
          </Button>
        </div>
        {/* ثبت‌شده‌های قبلی زیرِ همان کادرِ ثبت — دفتر یک‌جا خوانده و نوشته می‌شود */}
        <LeadTimeline events={detail?.events ?? null} error={detailError} />
      </div>

      <div className="space-y-1.5">
        <Label>وضعیت</Label>
        <div className="flex flex-wrap gap-2">
          {WRITABLE.map((s) => (
            <Button
              key={s}
              type="button"
              size="sm"
              variant={lead.status === s ? "accent" : "outline"}
              // «سرد شده» تا پرشدنِ کادرِ دلیل بسته می‌ماند. متنِ جانشین ساختن
              // (مثلاً «دلیلی ثبت نشد») همان اعتبارسنجی عمدیِ سرور را بی‌اثر
              // می‌کرد و دفترِ پیگیری را با نوفه پر می‌کرد
              disabled={
                pending ||
                lead.status === "won" ||
                lead.status === s ||
                (s === "lost" && !lostReason.trim())
              }
              onClick={() =>
                run(`وضعیت به «${STATUS_META[s].label}» رفت`, () =>
                  apiFetch(`/api/v1/leads/${lead.id}`, {
                    method: "PATCH",
                    body: { status: s, ...(s === "lost" ? { lostReason: lostReason.trim() } : {}) },
                  }),
                )
              }
            >
              {STATUS_META[s].label}
            </Button>
          ))}
        </div>
        <Input
          value={lostReason}
          onChange={(e) => setLostReason(e.target.value)}
          placeholder="برای «سرد شده» دلیل لازم است"
        />
      </div>

      {/* پروندهٔ همین شماره از قبل هست — بدون این خط، «پرونده بساز» به `409`ِ
          گاردِ تکراری می‌خورد یا (اگر پرونده بعد از سرنخ ساخته شده باشد) پروندهٔ
          دومِ همان آدم درست می‌شد و انتسابِ درآمد بین دو پرونده تکه‌تکه می‌ماند */}
      {match && (
        <p className="rounded-[12px] border bg-muted px-[14px] py-[10px] text-[12px]">
          <span className="text-muted-foreground">این شماره از قبل پرونده دارد: </span>
          {match.name} ({match.code})
        </p>
      )}

      <DialogFooter className="border-t pt-4">
        {/* شمارهٔ دارای پرونده باید به همان پرونده متصل شود؛ ساخت تکراری مجاز نیست. */}
        {match && (
          <Button
            type="button"
            disabled={pending || closed}
            onClick={() =>
              run("به پروندهٔ موجود وصل شد", () =>
                apiFetch(`/api/v1/leads/${lead.id}/convert`, {
                  method: "POST",
                  body: { patientId: match.id },
                }),
              )
            }
          >
            به پروندهٔ موجود وصل کن
          </Button>
        )}
        <Button
          type="button"
          variant={match ? "outline" : "default"}
          disabled={pending || closed || !!match}
          onClick={() =>
            run("پروندهٔ بیمار ساخته شد", () =>
              apiFetch(`/api/v1/leads/${lead.id}/convert`, { method: "POST", body: {} }),
            )
          }
        >
          {lead.status === "won" ? "قبلاً پرونده دارد" : "پرونده بساز"}
        </Button>
      </DialogFooter>
    </div>
  )
}
