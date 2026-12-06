"use client"

// طرح `1d` — صفحهٔ پذیرش. عنصر شاخص: نوار جست‌وجوی بزرگ بعلاوهٔ فهرست نتیجه.
// همان `API`های موجود را می‌خواند؛ هیچ مسیر تازه‌ای لازم نداشت جز `lastVisitAt`
// که به فهرست بیماران اضافه شد.
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CalendarDays, ChevronDown, Loader2, Search, UserPlus } from "lucide-react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { useSession } from "@/components/session-context"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import {
  EmptyState,
  ListCard,
  ListRow,
  PageHeader,
  Skeleton,
  StatusPill,
  type PillTone,
} from "@/components/design-bits"
import { formatJalali, formatJalaliLong, formatTehranTime, tehranIsoDate } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { PARTIAL_FILE_LABEL, isValidPartialPhone } from "@/lib/patient-file"
import { buildReceptionPatientCreateBody } from "@/lib/reception-intake"
import { usePatientSearch } from "@/lib/use-patient-search"
import { visitHref } from "@/lib/visit"
// همان فهرستِ منبعِ سرنخ (کلاینت‌امن، `drizzle` نمی‌کشد) — تعریف دوم نمی‌سازیم
import { SOURCE_LABEL } from "../marketing/lead-labels"
import type { CustomFieldDef } from "@/lib/custom-fields"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type Line = { id: string; code: string; name: string; ownsClients: boolean }
type Provider = { id: string; name: string; code: string | null; lineId: string | null }
/** مقدار «مشتری خودِ کلینیک» در `Select` — رشتهٔ خالی در `Radix` مجاز نیست */
const CLINIC_OWNER = "clinic"
const NO_PROVIDER = "none"

type PatientRow = {
  id: string
  code: string
  name: string
  phone: string | null
  originLineId: string
  lastVisitAt: string | null
}
type Appointment = {
  id: string
  patientName: string
  serviceName: string | null
  providerName: string | null
  startsAt: string
  status: string
}

const DAY_MS = 86_400_000

/** «فعال / کم‌رفت‌وآمد / بی‌سابقه» — تنها چیزی که از داده واقعی درمی‌آید */
function visitTone(lastVisitAt: string | null): { label: string; tone: PillTone } {
  if (!lastVisitAt) return { label: "بدون خدمت", tone: "gray" }
  const days = (Date.now() - new Date(lastVisitAt).getTime()) / DAY_MS
  if (days <= 90) return { label: "فعال", tone: "green" }
  if (days <= 365) return { label: "کم‌رفت‌وآمد", tone: "amber" }
  return { label: "قدیمی", tone: "gray" }
}

/**
 * `embedded`: داخل «امروز» (`/flow`) رندر می‌شود — سربرگ و پدِ صفحه را خودِ
 * میزبان می‌دهد. صفحهٔ مستقل `/reception` فقط به همان‌جا هدایت می‌کند.
 */
export function ReceptionView({ embedded = false }: { embedded?: boolean } = {}) {
  const session = useSession()
  const router = useRouter()
  const [query, setQuery] = React.useState("")
  const [lines, setLines] = React.useState<Line[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [appointments, setAppointments] = React.useState<Appointment[]>([])
  const { rows, total, searching, error: searchError, hasMore, loadMore, refresh } = usePatientSearch<PatientRow>(query)

  React.useEffect(() => {
    apiFetch<Line[]>("/api/v1/lines")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<{ rows: Appointment[] }>(`/api/v1/appointments?day=${tehranIsoDate(new Date())}`)
      // «حالا» همان لحظهٔ رسیدن داده است — خواندن ساعت هنگام رندر ناخالص است
      .then((r) => setAppointments((r.rows ?? []).filter((a) => new Date(a.startsAt).getTime() >= Date.now())))
      .catch((e: Error) => toast.error(e.message))
  }, [])

  // نوبت‌های باقی‌ماندهٔ امروز — گذشته‌ها هنگام دریافت داده کنار گذاشته شده‌اند
  const upcoming = appointments
    .filter((a) => a.status !== "canceled" && a.status !== "expired")
    .slice(0, 3)
  const hasQuery = query.trim().length > 0
  // نتیجهٔ جست‌وجوی قبلی نباید بعد از پاک‌کردن ورودی بماند
  const visible = hasQuery ? rows : []

  return (
    <div className="flex flex-col">
      {!embedded && (
      <PageHeader eyebrow={formatJalaliLong(new Date())} title="پذیرش">
        {/* «بیماران» از منو برداشته شد (تصمیم مالک ۲۰۲۶-۰۸-۱۱) — جستجوی مراجع
            همین‌جاست و فهرست کامل یک کلیک آن‌طرف‌تر */}
        <Button variant="outline" asChild>
          <Link href="/patients">مشاهده لیست بیماران</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/appointments">تقویم نوبت‌ها</Link>
        </Button>
      </PageHeader>
      )}
      <div className={embedded ? "flex flex-col gap-4" : "flex flex-col gap-4 px-[26px] py-5"}>

      <div className="flex h-14 items-center gap-3.5 rounded-2xl border bg-card px-4">
        <Search className="size-[18px] flex-none text-muted-foreground" strokeWidth={1.7} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="نام، کد پرونده یا شمارهٔ تماس"
          aria-label="جست‌وجوی مراجع"
          // فیلد لختِ داخل کادر جست‌وجو؛ ارتفاعش را خودش باید بدهد
          className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground max-md:min-h-[44px] max-md:text-[16px]"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_344px]">
        <div className="flex flex-col gap-2.5">
          {hasQuery && (
            <div className="text-xs text-muted-foreground">
              {searchError ? (
                <span role="alert" className="text-destructive">
                  جست‌وجو انجام نشد: {searchError}{" "}
                  <button type="button" className="underline" onClick={refresh}>
                    تلاش دوباره
                  </button>
                </span>
              ) : searching ? (
                "در حال جست‌وجو…"
              ) : (
                `${toPersianDigits(String(total))} نتیجه برای «${query.trim()}»`
              )}
            </div>
          )}

          <ListCard>
            {!hasQuery ? (
              <EmptyState icon={Search}>برای دیدن پرونده، نام یا کد مراجع را بنویسید</EmptyState>
            ) : searchError ? (
              // خطا «پرونده‌ای پیدا نشد» نیست — آن پیام به ساخت پروندهٔ تکراری هل می‌داد
              <EmptyState icon={Search}>جست‌وجو انجام نشد؛ «تلاش دوباره» را بزنید</EmptyState>
            ) : searching && !visible.length ? (
              <div className="space-y-2 p-3">
                {Array.from({ length: 3 }, (_, i) => (
                  <Skeleton key={i} className="h-14" />
                ))}
              </div>
            ) : visible.length ? (
              <>
                {visible.map((p) => {
                  const tone = visitTone(p.lastVisitAt)
                  return (
                    <ListRow
                      key={p.id}
                      onClick={() => router.push(`/patients/${p.id}`)}
                      initial={p.name.slice(0, 1)}
                      title={p.name}
                      // کد و تلفن لاتین می‌مانند — منشی همان‌طور می‌خواندشان
                      subtitle={
                        <span dir="ltr">
                          {p.code} · {p.phone ?? "—"}
                        </span>
                      }
                    >
                      <StatusPill tone={tone.tone}>{tone.label}</StatusPill>
                      <span className="hidden w-28 flex-none text-start text-[11px] text-muted-foreground sm:block">
                        {p.lastVisitAt ? `آخرین: ${formatJalali(p.lastVisitAt)}` : "—"}
                      </span>
                    </ListRow>
                  )
                })}
                {hasMore && (
                  <div className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full"
                      onClick={loadMore}
                      disabled={searching}
                    >
                      نمایش بیشتر
                    </Button>
                  </div>
                )}
              </>
            ) : (
              // اینجا یک‌بار دکمهٔ «ثبت به‌عنوان سرنخ» گذاشته شد و مالک ردش کرد:
              // منشی با دو مفهومِ «مراجع» و «سرنخ» گیج می‌شود. میز پذیرش فقط
              // پرونده می‌سازد (تصمیم مالک ۲۰۲۶-۰۸-۱۵)
              <EmptyState icon={Search}>
                پرونده‌ای پیدا نشد — از پنل کناری ثبت کنید (برای نوبت، {PARTIAL_FILE_LABEL} کافی است)
              </EmptyState>
            )}
          </ListCard>

          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <div className="font-heading text-sm font-medium">نوبت‌های بعدی امروز</div>
              <Link
                href="/appointments"
                className="text-[11.5px] text-primary max-md:inline-flex max-md:min-h-[44px] max-md:items-center"
              >
                تقویم کامل
              </Link>
            </div>
            {upcoming.length ? (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {/* کاشی به پنلِ همان نوبت می‌رود (فاز ۳)؛ ردیفِ بی‌نامِ لاین دیگر لینک نمی‌گیرد */}
                {upcoming.map((a) => (
                  <Link
                    key={a.id}
                    href={a.patientName ? visitHref(a.id, a.startsAt) : "#"}
                    aria-disabled={!a.patientName}
                    onClick={(e) => !a.patientName && e.preventDefault()}
                    className="rounded-xl bg-muted/50 p-3 transition-colors hover:bg-muted"
                  >
                    <div className="font-heading text-[15px] font-semibold">
                      {formatTehranTime(a.startsAt)}
                    </div>
                    <div className="mt-1 truncate text-[11.5px]">{a.patientName}</div>
                    <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                      {[a.serviceName, a.providerName].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState icon={CalendarDays}>نوبت دیگری برای امروز نمانده</EmptyState>
            )}
          </div>
        </div>

        <QuickIntake
          // «خود کلینیک» برای همه باز است، ولی نقش «لاین» فقط لاین خودش را
          // مالک می‌کند — بقیه روی ثبت `403` می‌گرفتند
          owningLines={lines.filter(
            (l) => l.ownsClients && (session.role !== "line" || l.id === session.lineId),
          )}
          providers={providers}
          onCreated={refresh}
        />
      </div>
      </div>
    </div>
  )
}

/** «ثبت سریع مراجع» — همان `POST /patients`، فقط چیده‌شده برای میز پذیرش */
function QuickIntake({
  owningLines,
  providers,
  onCreated,
}: {
  owningLines: Line[]
  providers: Provider[]
  onCreated: () => void
}) {
  const router = useRouter()
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [ownerId, setOwnerId] = React.useState(CLINIC_OWNER)
  const [ownerProviderId, setOwnerProviderId] = React.useState(NO_PROVIDER)
  // بدون پیش‌فرض: پیش‌فرض یعنی همه روی همان یکی می‌مانند و ستون بی‌خاصیت می‌شود
  const [source, setSource] = React.useState("")
  const [sourceError, setSourceError] = React.useState<string | null>(null)
  const [phoneError, setPhoneError] = React.useState<string | null>(null)
  const [custom, setCustom] = React.useState<Record<string, unknown>>({})
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])
  const [pending, setPending] = React.useState(false)
  /** LAZ-36: نوبت با نام+موبایل؛ قبل از خدمت باید کامل شود */
  const [partial, setPartial] = React.useState(false)
  const submittingRef = React.useRef(false)

  const lineProviders = ownerId === CLINIC_OWNER ? [] : providers.filter((p) => p.lineId === ownerId)

  React.useEffect(() => {
    apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=patient")
      .then(setDefs)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  // مشتریِ لاینِ مالک از بازاریابیِ کلینیک نیامده — نه پرسیده می‌شود نه سرنخ
  // می‌سازد (تصمیم مالک ۲۰۲۶-۰۸-۱۵)
  const clinicOwned = ownerId === CLINIC_OWNER

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current || pending) return
    if (partial) {
      if (!isValidPartialPhone(phone)) {
        setPhoneError("برای پروندهٔ نیمه‌باز شماره موبایل معتبر الزامی است")
        return
      }
      setPhoneError(null)
    } else if (clinicOwned && !source) {
      setSourceError("طریقه آشنایی را انتخاب کنید")
      return
    }
    setSourceError(null)
    setPhoneError(null)
    submittingRef.current = true
    setPending(true)
    try {
      const body = buildReceptionPatientCreateBody({
        partial,
        name,
        phone,
        originLineId: ownerId === CLINIC_OWNER ? null : ownerId,
        originProviderId: ownerProviderId === NO_PROVIDER ? null : ownerProviderId,
        source: clinicOwned ? source : undefined,
        custom,
      })
      const created = await apiFetch<{ id: string }>("/api/v1/patients", {
        method: "POST",
        body,
      })
      toast.success(partial ? `پروندهٔ ${PARTIAL_FILE_LABEL} ساخته شد` : "مراجع ثبت شد")
      setName("")
      setPhone("")
      setOwnerId(CLINIC_OWNER)
      setOwnerProviderId(NO_PROVIDER)
      setSource("")
      setSourceError(null)
      setPhoneError(null)
      setCustom({})
      setPartial(false)
      onCreated()
      // نیمه‌باز → مستقیم نوبت؛ کامل → پرونده برای تکمیل فیلدها
      router.push(partial ? `/appointments?patient=${created.id}` : `/patients/${created.id}`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      submittingRef.current = false
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex h-fit flex-col rounded-2xl border bg-card p-4">
      {/*
       * موبایل: کل فرم زیر یک بخش تاشو. کار اصلی این صفحه جست‌وجوست و این فرم
       * هفت فیلد دارد؛ بسته که باشد، جست‌وجو و نتیجه‌ها یک پرده بالاتر می‌آیند.
       * روی دسکتاپ ستون کناری خودش را دارد، پس `open` می‌ماند و `summary`
       * کلیک‌ناپذیر می‌شود تا کسی ناخواسته جمعش نکند.
       *
       * `details` بومی است — نه `state`، نه کتابخانه، و با صفحه‌کلید و
       * صفحه‌خوان از اول درست کار می‌کند.
       */}
      {/*
       * موبایل: فرم بسته باز می‌شود تا جست‌وجو — کار اصلی این صفحه — یک پرده
       * بالاتر بیاید. دسکتاپ ستون کناری خودش را دارد، پس همیشه باز است.
       *
       * چرا `checkbox` و نه `details`: مرورگر محتوای `details` بسته را با
       * `content-visibility` پنهان می‌کند، نه `display`، پس با هیچ کلاسی روی
       * `md` نمی‌شد بازش کرد و ستون دسکتاپ خالی می‌ماند. با `peer` هر دو
       * حالت قطعی‌اند و هیچ `state`ی هم لازم نیست.
       */}
      <input id="qf-toggle" type="checkbox" className="peer sr-only" />
      <label
        htmlFor="qf-toggle"
        className="group/qf flex cursor-pointer items-center gap-2 font-heading text-sm font-medium max-md:min-h-[44px] md:pointer-events-none"
      >
        <UserPlus className="size-4 text-muted-foreground" strokeWidth={1.6} />
        ثبت سریع مراجع
        <ChevronDown
          aria-hidden
          className="ms-auto size-4 text-muted-foreground transition-transform peer-checked:rotate-180 md:hidden"
        />
      </label>
      <div className="mt-3 hidden flex-col gap-3 peer-checked:flex md:flex">
      <p className="text-[11.5px] text-muted-foreground">اگر پرونده‌ای پیدا نشد، از همین‌جا</p>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-muted/60 px-3.5 py-3">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-foreground"
          checked={partial}
          onChange={(e) => {
            setPartial(e.target.checked)
            setSourceError(null)
            setPhoneError(null)
          }}
        />
        <span className="min-w-0">
          <span className="block text-[12.5px] font-medium">پروندهٔ {PARTIAL_FILE_LABEL}</span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            فقط نام و موبایل برای نوبت؛ قبل از ثبت خدمت کامل کنید.
          </span>
        </span>
      </label>
      <div className="space-y-1.5">
        <Label htmlFor="q-name">نام و نام خانوادگی</Label>
        <Input id="q-name" value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="q-phone">موبایل</Label>
        <Input
          id="q-phone"
          dir="ltr"
          className="text-right"
          value={phone}
          required={partial || undefined}
          aria-invalid={phoneError ? true : undefined}
          aria-describedby={phoneError ? "q-phone-error" : undefined}
          onChange={(e) => {
            setPhone(e.target.value)
            setPhoneError(null)
          }}
        />
        {phoneError && (
          <p id="q-phone-error" role="alert" className="text-[11px] text-destructive">
            {phoneError}
          </p>
        )}
      </div>
      {!partial && (
        <>
      <div className="space-y-1.5">
        <Label htmlFor="q-owner">مالکیت اولیه</Label>
        <Select
          value={ownerId}
          onValueChange={(v) => {
            setOwnerId(v)
            setOwnerProviderId(NO_PROVIDER)
          }}
        >
          <SelectTrigger id="q-owner" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLINIC_OWNER}>خود کلینیک</SelectItem>
            {/* فقط لاین‌های دارای مالکیت مستقل */}
            {owningLines.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {/* بعد از «مالکیت» چون به همان وابسته است — مشتریِ لاینِ مالک از
          بازاریابیِ کلینیک نیامده، پس نه پرسیده می‌شود نه سرنخ می‌سازد */}
      {clinicOwned && (
        <div className="space-y-1.5">
          <Label htmlFor="q-source">طریقه آشنایی</Label>
          <Select
            value={source}
            onValueChange={(v) => {
              setSource(v)
              setSourceError(null)
            }}
          >
            <SelectTrigger
              id="q-source"
              className="w-full"
              aria-invalid={sourceError ? true : undefined}
              aria-describedby={sourceError ? "q-source-error" : undefined}
            >
              <SelectValue placeholder="انتخاب کنید" />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SOURCE_LABEL).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {sourceError ? (
            <p id="q-source-error" role="alert" className="text-[11px] text-destructive">
              {sourceError}
            </p>
          ) : (
            source === "referral" && (
              <p className="text-[11px] text-muted-foreground">
                نامِ معرف را در فیلد «منبع ارجاع» پایین بنویسید.
              </p>
            )
          )}
        </div>
      )}
      {/* حرف دوم کد پرونده — `FM` یعنی فیشالِ محمدی */}
      {lineProviders.length > 0 && (
        <div className="space-y-1.5">
          <Label htmlFor="q-owner-provider">ارائه‌دهندهٔ مالک</Label>
          <Select value={ownerProviderId} onValueChange={setOwnerProviderId}>
            <SelectTrigger id="q-owner-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PROVIDER}>— بدون تفکیک —</SelectItem>
              {lineProviders.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                  {p.code ? ` (${p.code})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
          <CustomFieldsForm defs={defs} values={custom} onChange={setCustom} />
        </>
      )}
          <Button type="submit" disabled={pending} aria-busy={pending || undefined} className="mt-1">
            {pending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                در حال ثبت…
              </>
            ) : partial ? (
              `ثبت ${PARTIAL_FILE_LABEL} و رفتن به نوبت`
            ) : (
              "ثبت و رفتن به پرونده"
            )}
          </Button>
      </div>
    </form>
  )
}
