"use client"

// صفحهٔ پروندهٔ بیمار = خودِ کارت `1e`.
//
// چیدمان از روی کارت پورت شده، نه از کد قبلی: سربرگ تمام‌عرض با آواتار ۵۰،
// سه کارت آمار ۱۴۳ پیکسلی، و زیرشان نقشهٔ نواحی کنار پنل «تاریخچهٔ ناحیه بعلاوهٔ
// ثبت جلسه». دوره‌ها و تاریخچهٔ کامل در طرح نیامده‌اند، پس با **الگوهای مشترک**
// زیر همان بخش می‌نشینند.
import * as React from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import { toast } from "sonner"
import { CalendarClock, CalendarPlus, Layers, Trash2, Wallet, type LucideIcon } from "lucide-react"
import { apiFetch } from "@/components/fetcher"
import {
  ageFromBirthDate,
  formatJalali,
  formatJalaliDay,
  formatJalaliLong,
  formatTehranTime,
  fromIsoDateOnly,
  toIsoDateOnly,
} from "@/lib/date"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { PhotoGallery } from "@/components/photo-gallery"
import { cn } from "@/lib/utils"
import { useCan } from "@/components/session-context"
import { toPersianDigits } from "@/lib/digits"
import { formatRial } from "@/components/money"
import { walletAvailableAmount } from "@/lib/patient-wallet-math"
import { WalletTopupDialog } from "./wallet-topup-dialog"
import { CompletePatientFileDialog } from "@/components/complete-patient-file-dialog"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import { Skeleton, StatusPill } from "@/components/design-bits"
import { PARTIAL_FILE_LABEL } from "@/lib/patient-file"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
import type { CustomFieldDef } from "@/lib/custom-fields"
import { PackagesSection, type CatalogPackage, type PatientPackage } from "./packages-section"

type Line = {
  id: string
  code: string
  name: string
  /** فقط لاین «مالک مشتری» مقصدِ انتقال پرونده است — همان قاعدهٔ فرم ساخت بیمار */
  ownsClients: boolean
  active: boolean
}
type Patient = {
  id: string
  code: string
  name: string
  phone: string | null
  originLineId: string
  originProviderId: string | null
  birthDate: string | null
  fileStatus?: "partial" | "complete"
  custom: Record<string, unknown>
  createdAt: string
}
/** نزدیک‌ترین نوبتِ پیشِ‌رو — کارت «نوبت بعدی» طرح `1e` */
type Upcoming = {
  id: string
  startsAt: string
  status: string
  serviceName: string
  providerName: string | null
}
type HistoryRow = {
  id: string
  performedAt: string
  amount: number
  discount: number
  paidAmount: number
  paymentMethod: string | null
  /** جلسهٔ دوره — پولش هنگام خرید گرفته شده و در بدهی ردیفی نمی‌نشیند (v1.30) */
  patientPackageId: string | null
  serviceName: string
  providerName: string
  lineCode: string
  lineName: string
  custom: Record<string, unknown>
}

/**
 * خدمتِ پیش از راه‌اندازی سامانه — از اکسل‌های دستیِ کلینیک، فقط خواندنی.
 * `providerName` متن است، نه ارجاع: بیشترشان پزشکی‌اند که دیگر اینجا نیست.
 */
type PastRow = {
  id: string
  performedOn: string
  providerName: string
  lineName: string | null
  serviceName: string | null
  serviceText: string | null
  amount: number
  source: string
  custom: Record<string, unknown>
}

/** شرح آزادِ ثبت‌شده روی رکورد (`custom.description`) — خالی یعنی `null` */
function describe(h: HistoryRow): string | null {
  const v = h.custom?.description
  return typeof v === "string" && v.trim() ? v.trim() : null
}


type Provider = { id: string; name: string; lineId: string | null }

export default function PatientDetailPage() {
  const { id } = useParams<{ id: string }>()
  // فروش پرونده را می‌خواند و دوره می‌فروشد، ولی ویرایش پرونده و ثبت خدمت برایش
  // `403` است (فاز ۴) — دکمه‌هایش پنهان می‌شوند
  const canWrite = useCan("management", "secretary", "line")
  const [patient, setPatient] = React.useState<Patient | null>(null)
  const [lines, setLines] = React.useState<Line[]>([])
  const [history, setHistory] = React.useState<HistoryRow[]>([])
  const [pastRows, setPastRows] = React.useState<PastRow[]>([])
  const [upcoming, setUpcoming] = React.useState<Upcoming | null>(null)
  const [packages, setPackages] = React.useState<PatientPackage[]>([])
  const [catalog, setCatalog] = React.useState<CatalogPackage[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [loading, setLoading] = React.useState(true)
  const [editOpen, setEditOpen] = React.useState(false)
  const [completeOpen, setCompleteOpen] = React.useState(false)
  const [sellOpen, setSellOpen] = React.useState(false)
  const [serviceDebt, setServiceDebt] = React.useState(0)
  const [walletBalance, setWalletBalance] = React.useState<number | null>(null)
  const [walletHeld, setWalletHeld] = React.useState(0)
  const [walletTopupOpen, setWalletTopupOpen] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [tab, setTab] = React.useState<"history" | "packages" | "photos">("history")
  const canTopupWallet = useCan("management", "secretary")

  const reload = React.useCallback(() => {
    Promise.all([
      apiFetch<Patient>(`/api/v1/patients/${id}`),
      apiFetch<{ rows: HistoryRow[]; pastRows: PastRow[]; upcoming: Upcoming | null; serviceDebt?: number }>(
        `/api/v1/patients/${id}/history`,
      ),
      apiFetch<PatientPackage[]>(`/api/v1/patient-packages?patient=${id}`),
      apiFetch<{ balance: number; held?: number }>(`/api/v1/patients/${id}/wallet`).catch(() => null),
    ])
      .then(([p, h, pkgs, wallet]) => {
        setPatient(p)
        setHistory(h.rows)
        setPastRows(h.pastRows ?? [])
        setUpcoming(h.upcoming)
        setServiceDebt(h.serviceDebt ?? 0)
        setPackages(pkgs)
        setWalletBalance(wallet ? wallet.balance : null)
        setWalletHeld(wallet?.held ?? 0)
        setLoadError(null)
      })
      // بدون این، `403` یا `404` صفحه را تا ابد روی اسکلت نگه می‌داشت (فاز ۴)
      .catch((e: Error) => {
        setLoadError(e.message)
        toast.error(e.message)
      })
      .finally(() => setLoading(false))
  }, [id])

  React.useEffect(() => {
    // `all=1` فقط برای **نام** لاینِ پرونده — لاینِ بایگانی‌شده هم باید نامش
    // را نشان دهد. فهرست خدمت پایین‌تر همان پیش‌فرضِ فعال است
    apiFetch<Line[]>("/api/v1/lines?all=1")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<CatalogPackage[]>("/api/v1/packages")
      .then(setCatalog)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  React.useEffect(() => {
    reload()
  }, [reload])

  if (!loading && !patient) {
    return (
      <div className="flex flex-col items-center gap-3 px-[26px] py-16 text-center">
        <p role="alert" className="text-[13px] text-muted-foreground">
          {loadError ?? "پرونده پیدا نشد"}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={reload}>
            تلاش دوباره
          </Button>
          <Button asChild variant="ghost">
            <Link href="/patients">فهرست بیماران</Link>
          </Button>
        </div>
      </div>
    )
  }

  if (loading || !patient) {
    return (
      <div className="flex flex-col gap-4 px-[26px] py-5">
        <Skeleton className="h-[54px]" />
        <Skeleton className="h-[143px]" />
        <Skeleton className="h-[618px]" />
      </div>
    )
  }

  const lineName = lines.find((l) => l.id === patient.originLineId)?.name ?? "—"
  // «معرف» ستون تازه‌ای نمی‌خواست: `origin_provider_id` از اول همین بود
  // («مالکیت اولیه: شخصِ معرف») و فقط نمایش داده نمی‌شد
  const referrerName = providers.find((p) => p.id === patient.originProviderId)?.name ?? null
  const birthDay = patient.birthDate ? patient.birthDate.slice(0, 10) : null
  const birthJalali = birthDay ? formatJalaliDay(birthDay) : ""
  const age = ageFromBirthDate(patient.birthDate)
  // بدهیِ خدمت‌ها را سرور با معادلهٔ صندوق می‌دهد (فاز ۲) — پرداخت، تخفیف و
  // استردادِ صندوق و پیش‌پرداخت را هم می‌بیند. بدهیِ دوره را خودِ دوره حمل
  // می‌کند (`price - paidAmount`)؛ جلسهٔ دوره در بدهیِ خدمت نمی‌نشیند.
  // دورهٔ لغوشده بدهی ندارد (فاز ۶)
  const packageDebt = packages
    .filter((p) => !p.canceledAt)
    .reduce((sum, p) => sum + Math.max(0, p.price - p.paidAmount), 0)
  const debt = serviceDebt + packageDebt
  const next = history[0] ?? null

  return (
    <div className="flex flex-col">
      {/* سربرگ تمام‌عرض — همان قاعدهٔ سربرگ همهٔ صفحه‌های طرح (`README §3`) */}
      <header className="flex flex-wrap items-center gap-[14px] border-b bg-card px-[26px] py-[22px]">
        <span className="flex size-[50px] flex-none items-center justify-center rounded-full bg-accent font-heading text-[18px] font-medium text-accent-foreground">
          {patient.name.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-[21px] font-medium">{patient.name}</h1>
            {patient.fileStatus === "partial" && (
              <StatusPill tone="amber">{PARTIAL_FILE_LABEL}</StatusPill>
            )}
          </div>
          <p className="mt-[3px] truncate text-[12px] text-muted-foreground">
            <span dir="ltr">{patient.code}</span> ·{" "}
            <span dir="ltr">{patient.phone ?? "—"}</span>
            {/* تاریخ تولد شمسی کنار سن — نبودن هر کدام خط را خراب نکند */}
            {birthJalali ? <> · {birthJalali}</> : null}
            {age !== null && <> · {toPersianDigits(String(age))} ساله</>}
            {" · "}لاین {lineName}
            {referrerName && <> · معرف {referrerName}</>}
          </p>
        </div>
        <div className="flex items-center gap-[9px] ms-auto">
          {canWrite && patient.fileStatus === "partial" && (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-[38px] rounded-[10px] px-[14px] text-[12.5px]"
                onClick={() => setCompleteOpen(true)}
              >
                تکمیل پرونده
              </Button>
              <CompletePatientFileDialog
                open={completeOpen}
                onOpenChange={setCompleteOpen}
                patient={{
                  id: patient.id,
                  name: patient.name,
                  phone: patient.phone,
                  originLineId: patient.originLineId,
                  custom: patient.custom,
                }}
                onCompleted={() => reload()}
              />
            </>
          )}
{canWrite && (
          <PatientEditDialog
            open={editOpen}
            onOpenChange={setEditOpen}
            patient={patient}
            lines={lines.filter(
              (l) => l.id === patient.originLineId || (l.active && l.ownsClients),
            )}
            onSaved={reload}
          />
          )}
          <Button asChild variant="accent" className="h-[38px] rounded-[10px] px-4 text-[13px]">
            <Link href={`/appointments?patient=${patient.id}`}>+ نوبت جدید</Link>
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        {/* کارت‌های آمار طرح: چیپ ۳۴، برچسب ۱۲، عدد ۱۸/۶۰۰، زیرنویس ۱۱٫۵ */}
        <div className="grid gap-[14px] sm:grid-cols-2 xl:grid-cols-4">
          {/* طرح `1e` «نوبت بعدی» را جلوتر از همه می‌گذارد — منشی می‌خواهد بداند
              این آدم کِی می‌آید، نه کِی آمده. نداشتنش خودش یک اقدام است، پس
              کارت به پانل «افزودن نوبت» لینک می‌شود */}
          <StatTile
            icon={CalendarPlus}
            tone="bg-primary/15 text-accent-foreground"
            label="نوبت بعدی"
            href={upcoming ? undefined : `/appointments?patient=${patient.id}`}
            value={
              upcoming ? (
                <>
                  {formatJalaliLong(upcoming.startsAt)}{" "}
                  <span dir="ltr" className="tabular-nums">
                    {toPersianDigits(formatTehranTime(upcoming.startsAt))}
                  </span>
                </>
              ) : (
                "نوبتی ثبت نشده"
              )
            }
            hint={
              upcoming
                ? `${upcoming.serviceName}${upcoming.providerName ? ` · ${upcoming.providerName}` : ""}`
                : "برای ثبت نوبت بزنید"
            }
          />
          <StatTile
            icon={CalendarClock}
            tone="bg-chart-1/20 text-accent-foreground"
            label="آخرین مراجعه"
            value={next ? formatJalaliLong(next.performedAt) : "—"}
            hint={next ? `${describe(next) ?? next.serviceName} · ${next.providerName}` : "هنوز خدمتی ثبت نشده"}
          />
          <StatTile
            icon={Wallet}
            tone="bg-status-booked/15 text-status-booked-fg"
            label={walletBalance !== null ? "کیف پول" : "ماندهٔ حساب"}
            value={formatRial(walletBalance !== null ? walletBalance : debt)}
            hint={
              walletBalance !== null
                ? [
                    `قابل استفاده ${formatRial(walletAvailableAmount(walletBalance, walletHeld))}`,
                    walletHeld > 0 ? `قفل‌شده ${formatRial(walletHeld)}` : null,
                    debt > 0 ? `بدهی خدمت ${formatRial(debt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : debt > 0
                  ? packageDebt > 0
                    ? `شامل ${formatRial(packageDebt)} بدهی دوره`
                    : "تسویه‌نشده"
                  : "تسویه‌شده"
            }
            action={
              walletBalance !== null && canTopupWallet ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => setWalletTopupOpen(true)}
                >
                  شارژ کیف پول
                </Button>
              ) : null
            }
          />
          <StatTile
            icon={Layers}
            tone="bg-status-done/15 text-status-done-fg"
            label="جلسات ثبت‌شده"
            value={`${toPersianDigits(String(history.length))} جلسه`}
            hint={`${toPersianDigits(String(packages.length))} دوره خریداری‌شده`}
          />
        </div>

        {/* تب‌ها (v1.77): پرونده پنج بخشِ پشت‌سرهم بود و یک اسکرولِ بلند؛ حالا
            هر بار فقط یک بخش رندر می‌شود — گالری هم فقط وقتی تبش باز شود
            عکس می‌خواند. وضعیت تب فقط در همین صفحه است؛ لینک عمیق لازم نشد. */}
        <div role="tablist" aria-label="بخش‌های پرونده" className="-mx-[26px] flex gap-[6px] overflow-x-auto px-[26px] pb-1">
          {(
            [
              { key: "history", label: "تاریخچه", count: history.length + pastRows.length },
              { key: "packages", label: "دوره‌ها", count: packages.filter((p) => !p.canceledAt).length },
              { key: "photos", label: "عکس‌ها", count: null },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "flex min-h-[44px] shrink-0 items-center gap-[6px] rounded-[11px] border px-[13px] text-[12.5px] transition-colors",
                tab === t.key
                  ? "border-primary bg-primary/[0.08] font-medium text-accent-foreground"
                  : "border-input text-muted-foreground hover:bg-muted",
              )}
            >
              {t.label}
              {t.count !== null && <span className="tabular-nums opacity-70">{toPersianDigits(String(t.count))}</span>}
            </button>
          ))}
        </div>

        {tab === "packages" && (
          <PackagesSection
            packages={packages}
            catalog={catalog}
            patientId={patient.id}
            open={sellOpen}
            onOpenChange={setSellOpen}
            onSaved={reload}
          />
        )}

        {/* طرح `1e` دکمهٔ «گالری قبل/بعد» دارد؛ اینجا تبِ خودش را دارد —
            فقط وقتی باز شود عکس‌ها خوانده می‌شوند */}
        {tab === "photos" && <PhotoGallery patientId={patient.id} />}

        {tab === "history" && (
          <>
            <HistorySection history={history} patientId={patient.id} onChanged={reload} />
            <PastServicesSection rows={pastRows} />
          </>
        )}
      </div>

      {walletBalance !== null && canTopupWallet ? (
        <WalletTopupDialog
          patientId={patient.id}
          patientName={patient.name}
          open={walletTopupOpen}
          onOpenChange={setWalletTopupOpen}
          onDone={reload}
        />
      ) : null}
    </div>
  )
}

/**
 * خدماتِ پیش از شهریور ۱۴۰۵ — از دفترهای اکسل کلینیک. بخشِ جدا از «تاریخچهٔ
 * خدمات» است، نه ردیف‌های ادغام‌شده در آن: این‌ها سندِ گذشته‌اند، نه رکوردی که
 * سامانه ساخته باشد، و نه ویرایش می‌شوند نه در تسویه‌ای می‌آیند.
 *
 * ردیف‌های ۱۴۰۴ مبلغ ندارند (تصمیم مالک ۲۰۲۶-۰۸-۲۲: هیچ رقمِ آن سال وارد نشود)
 * و به‌جای عددِ صفر، «بدون مبلغ» نشان داده می‌شوند — صفر یعنی رایگان، و آن
 * حرفِ دیگری است.
 */
function PastServicesSection({ rows }: { rows: PastRow[] }) {
  if (rows.length === 0) return null
  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex items-center justify-between px-[17px] py-[15px]">
        <div className="text-[13.5px] font-medium">خدمات پیشین</div>
        <div className="text-[11px] text-muted-foreground">
          {toPersianDigits(String(rows.length))} ردیف · از دفترهای پیش از شهریور ۱۴۰۵
        </div>
      </div>
      <div className="flex flex-col gap-[7px] px-[17px] pb-[17px]">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-[12px] rounded-[12px] bg-muted px-[13px] py-[11px]">
            <div className="w-[74px] flex-none text-[12.5px] font-medium">
              {formatJalali(r.performedOn, "d MMM yy")}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px]">
                {r.serviceText ?? r.serviceName ?? "بدون شرح"}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {r.providerName}
                {r.lineName ? ` · ${r.lineName}` : ""}
              </div>
            </div>
            <div className="h-fit flex-none rounded-full bg-muted-foreground/10 px-[10px] py-[4px] text-[11px] font-medium text-muted-foreground">
              {r.custom?.amounts_omitted ? "بدون مبلغ" : formatRial(r.amount)}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/**
 * کارت آمار کارت `1e` — چیپ ته‌رنگ، برچسب کوچک، عدد ۱۸/۶۰۰.
 * طرح به هر کارت ته‌رنگِ **جدا** می‌دهد (بنفش/کهربایی/سبز)؛ هر سه هم‌رنگ بودن،
 * سه عدد بی‌ربط را یک خانواده نشان می‌داد.
 */
function StatTile({
  icon: Icon,
  tone,
  label,
  value,
  hint,
  href,
  action,
}: {
  icon: LucideIcon
  tone: string
  label: string
  value: React.ReactNode
  hint: React.ReactNode
  /** با `href` کارت خودش اقدام می‌شود — «نوبتی نیست» یعنی «یکی بگذار» */
  href?: string
  action?: React.ReactNode
}) {
  const body = (
    <>
      <div className="flex items-center gap-[9px]">
        <span className={`flex size-[34px] flex-none items-center justify-center rounded-[10px] ${tone}`}>
          <Icon className="size-[17px]" strokeWidth={1.5} />
        </span>
        <span className="text-[12px] text-muted-foreground">{label}</span>
      </div>
      <div className="mt-[10px] text-[18px] font-semibold">{value}</div>
      <div className="mt-[11px] text-[11.5px] leading-5 text-muted-foreground">{hint}</div>
      {action}
    </>
  )
  const shell = "rounded-2xl border bg-card px-[17px] py-[15px]"
  return href ? (
    <Link href={href} className={`${shell} block transition-colors hover:bg-surface-hover`}>
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  )
}

/** تاریخچهٔ کامل — همان الگوی ردیف، با ستون ۴۴ پیکسلیِ تاریخ */
function HistorySection({
  history,
  patientId,
  onChanged,
}: {
  history: HistoryRow[]
  patientId: string
  onChanged: () => void
}) {
  /**
   * حذفِ خدمتِ گذشته فقط از دسترسی مدیریت (تصمیم مالک ۲۰۲۶-۰۸-۱۷).
   * `DELETE /service-records/:id` از اول برای مدیریت باز بود — نقشِ `line` و
   * `secretary` رکوردِ تأییدشده را نمی‌توانند حذف کنند — ولی هیچ دکمه‌ای
   * نداشت، پس عملاً فقط خدمتِ همان ویزیتِ باز پاک‌شدنی بود.
   */
  const canDelete = useCan("management")
  const canRecord = useCan("management", "secretary", "line")
  const [busy, setBusy] = React.useState<string | null>(null)

  async function remove(row: HistoryRow) {
    const label = `${describe(row) ?? row.serviceName} — ${formatJalali(row.performedAt, "d MMMM")}`
    if (!window.confirm(`«${label}» از پروندهٔ این بیمار حذف شود؟`)) return
    setBusy(row.id)
    try {
      await apiFetch(`/api/v1/service-records/${row.id}`, { method: "DELETE" })
      toast.success("خدمت حذف شد")
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex items-center justify-between px-[17px] py-[15px]">
        <div className="text-[13.5px] font-medium">تاریخچهٔ خدمات</div>
        {/* ثبت خدمتِ گذشته از همین‌جا: فرم ثبت خدمت تاریخ دلخواه می‌پذیرد،
            فقط دورهٔ تسویهٔ بسته را رد می‌کند */}
        {canRecord && (
          <Button asChild variant="outline" size="sm" className="h-[34px] rounded-[10px] text-[12.5px]">
            <Link href={`/service-records/new?patient=${patientId}`}>ثبت خدمت</Link>
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-[7px] px-[17px] pb-[17px]">
        {history.length === 0 ? (
          <div className="rounded-xl border border-dashed p-6 text-center text-[12px] text-muted-foreground">
            تاریخچه‌ای ثبت نشده است
          </div>
        ) : (
          history.map((h) => (
            <div key={h.id} className="flex items-center gap-[12px] rounded-[12px] bg-muted px-[13px] py-[11px]">
              {/* ستون ۷۴ پیکسلی طرح: «۱۲ مرداد» جا می‌شود، سالِ کامل نه */}
              <div className="w-[74px] flex-none text-[12.5px] font-medium">
                {formatJalali(h.performedAt, "d MMMM")}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px]">{describe(h) ?? h.serviceName}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {h.providerName} · {h.lineName}
                </div>
              </div>
              <div className="h-fit flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground">
                {formatRial(h.amount)}
              </div>
              {canDelete && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => remove(h)}
                  aria-label="حذف این خدمت"
                  className="flex size-[34px] max-md:size-[44px] flex-none items-center justify-center rounded-[10px] text-status-canceled-fg transition-colors hover:bg-surface-hover disabled:opacity-50"
                >
                  <Trash2 className="size-[15px]" aria-hidden />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  )
}

/** مقدارِ «استخر مشترک» در `Select` — رشتهٔ خالی به `SelectItem` داده نمی‌شود */
const NO_LINE = "__none__"

function PatientEditDialog({
  open,
  onOpenChange,
  patient,
  lines,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  patient: Patient
  lines: Line[]
  onSaved: () => void
}) {
  /**
   * انتقال مالکیت پرونده — فقط مدیریت (تصمیم مالک ۲۰۲۶-۰۸-۱۷). سرور هم همین
   * گارد را دارد؛ این‌جا فقط فیلد را پنهان می‌کند.
   */
  const canMoveOwner = useCan("management")
  const [originLineId, setOriginLineId] = React.useState(patient.originLineId ?? NO_LINE)
  /** کد دستی — لازم شد چون انتقال مالکیت پیشوند کد را جا می‌گذارد */
  const [code, setCode] = React.useState(patient.code)
  const [name, setName] = React.useState(patient.name)
  const [phone, setPhone] = React.useState(patient.phone ?? "")
  const [birthDate, setBirthDate] = React.useState<Date | null>(
    patient.birthDate ? fromIsoDateOnly(patient.birthDate.slice(0, 10)) : null,
  )
  const [custom, setCustom] = React.useState<Record<string, unknown>>(patient.custom)
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])
  const [pending, setPending] = React.useState(false)

  // ریست فرم در رویداد باز شدن، نه در effect — setState همزمان در effect ممنوع (lint)
  function handleOpenChange(next: boolean) {
    if (next) {
      setName(patient.name)
      setPhone(patient.phone ?? "")
      setOriginLineId(patient.originLineId ?? NO_LINE)
      setCode(patient.code)
      setCustom(patient.custom)
      apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=patient")
        .then(setDefs)
        .catch((e: Error) => toast.error(e.message))
    }
    onOpenChange(next)
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    try {
      await apiFetch(`/api/v1/patients/${patient.id}`, {
        method: "PATCH",
        // خالی یعنی پاک کردن شماره — undefined کلید را از JSON می‌انداخت و شماره قدیمی می‌ماند
        body: {
          name,
          phone: phone.trim() || null,
          birthDate: birthDate ? toIsoDateOnly(birthDate) : null,
          custom,
          // کلید فقط وقتی فرستاده می‌شود که کاربر حق دارد؛ وجودِ خودِ کلید
          // برای نقش‌های دیگر `403` می‌گیرد، حتی اگر مقدارش عوض نشده باشد
          // این دو کلید فقط وقتی فرستاده می‌شوند که کاربر حق دارد؛ وجودِ خودِ
          // کلید برای نقش‌های دیگر `403` می‌گیرد، حتی اگر مقدارش عوض نشده باشد
          ...(canMoveOwner
            ? {
                originLineId: originLineId === NO_LINE ? null : originLineId,
                // کد دست‌نخورده اصلاً فرستاده نمی‌شود تا بی‌دلیل به قید یکتایی نخورد
                ...(code.trim() !== patient.code ? { code: code.trim() } : {}),
              }
            : {}),
        },
      })
      toast.success("تغییرات ذخیره شد")
      onOpenChange(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="h-[38px] rounded-[10px] bg-muted px-[14px] text-[12.5px]">
          ویرایش پرونده
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ویرایش بیمار</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="pe-name">نام</Label>
            <Input id="pe-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pe-phone">تلفن</Label>
            <Input
              id="pe-phone"
              dir="ltr"
              className="text-right"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            {/* تاریخ تولد ذخیره می‌شود، نه سن — عددِ سن هر سال کهنه می‌شود */}
            <Label htmlFor="pe-birth">تاریخ تولد</Label>
            <JalaliDatePicker id="pe-birth" value={birthDate} onChange={setBirthDate} />
          </div>
          {canMoveOwner && (
            <div className="space-y-1.5">
              <Label htmlFor="pe-code">کد پرونده</Label>
              <Input
                id="pe-code"
                dir="ltr"
                className="text-right"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <p className="text-[11px] text-muted-foreground">
                خودکار ساخته می‌شود و معمولاً دست‌نخورده می‌ماند. بعد از عوض‌کردن لاین مالک،
                پیشوند کد خودش به‌روز نمی‌شود — اینجا دستی درستش کنید. حرف بزرگ و بعد شماره،
                مثل `FT2996` یا `C3010`.
              </p>
            </div>
          )}
          {canMoveOwner && (
            <div className="space-y-1.5">
              <Label htmlFor="pe-line">لاین مالک</Label>
              <Select value={originLineId} onValueChange={setOriginLineId}>
                <SelectTrigger id="pe-line" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_LINE}>بدون مالک (استخر مشترک)</SelectItem>
                  {lines.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                مالکیت پرونده تعیین می‌کند کدام لاین می‌تواند رویش بنویسد. «بدون مالک» یعنی
                پرونده در استخر مشترک است و کارش با پذیرش و مدیریت است.
              </p>
            </div>
          )}
          <CustomFieldsForm defs={defs} values={custom} onChange={setCustom} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ذخیره…" : "ذخیره"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
