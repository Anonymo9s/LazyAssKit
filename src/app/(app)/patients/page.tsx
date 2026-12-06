"use client"

import * as React from "react"
import { Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { formatJalali, toIsoDateOnly } from "@/lib/date"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { maskPhone, patientCreatePrefillFromQuery, toPersianDigits } from "@/lib/digits"
import { Loader2, Users } from "lucide-react"
import { CustomFieldsForm } from "@/components/custom-fields-form"
import { EmptyState, ListCard, ListRow, PageHeader, Skeleton, StatusPill } from "@/components/design-bits"
import { useCan, useSession } from "@/components/session-context"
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
// برچسب‌های منبع کلاینت‌امن‌اند (`drizzle` نمی‌کشند) و همان فهرستی‌اند که
// «طریقه آشنایی» از آن انتخاب می‌شود — تعریف دوم نمی‌سازیم
import { SOURCE_LABEL } from "../marketing/lead-labels"
import type { CustomFieldDef } from "@/lib/custom-fields"

type Line = { id: string; code: string; name: string; ownsClients: boolean; active: boolean }
type Provider = { id: string; name: string; code: string | null; lineId: string | null }
/** «بدون تفکیک» در `Select` — رشتهٔ خالی در `Radix` مجاز نیست */
const NO_PROVIDER = "none"
type PatientRow = {
  id: string
  code: string
  name: string
  phone: string | null
  originLineId: string | null
  fileStatus?: "partial" | "complete"
  custom: Record<string, unknown>
  createdAt: string
}

const ALL_LINES = "all"
const ALL_FILE = "all"
/** مقدار «بدون مالک شخصی» در `Select` — رشتهٔ خالی در `Radix` مجاز نیست */
const CLINIC_OWNER = "clinic"
const PAGE_SIZE = 20

/** `useSearchParams` بدون مرز `Suspense` در dev نشان «1 Issue» می‌دهد */
export default function PatientsPage() {
  return (
    <Suspense fallback={<Skeleton className="m-7 h-72" />}>
      <PatientsView />
    </Suspense>
  )
}

function PatientsView() {
  // ثبت پرونده کارِ پذیرش است (`/reception` فقط مدیریت و منشی)
  const canReceive = useCan("management", "secretary")
  const router = useRouter()
  const searchParams = useSearchParams()
  const session = useSession()
  const [query, setQuery] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [lineFilter, setLineFilter] = React.useState(ALL_LINES)
  const [fileFilter, setFileFilter] = React.useState(ALL_FILE)
  const [page, setPage] = React.useState(1)
  const [lines, setLines] = React.useState<Line[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [rows, setRows] = React.useState<PatientRow[]>([])
  const [total, setTotal] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [createPrefill, setCreatePrefill] = React.useState({ name: "", phone: "" })
  const [error, setError] = React.useState("")
  const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null)
  const requestRef = React.useRef<AbortController | null>(null)
  const urlSeeded = React.useRef(false)

  React.useEffect(() => {
    if (urlSeeded.current) return
    const q = searchParams.get("q")?.trim()
    if (!q) return
    urlSeeded.current = true
    // تلفن فارسی/عربی را `\D` خام اشتباه نام می‌گرفت — `patientCreatePrefillFromQuery`
    const prefill = patientCreatePrefillFromQuery(q)
    const openDialog = session.role !== "line"
    window.setTimeout(() => {
      setQuery(q)
      setCreatePrefill(prefill)
      if (openDialog) setDialogOpen(true)
    }, 0)
  }, [searchParams, session.role])

  React.useEffect(() => {
    // ریست صفحه هم داخل همان debounce — setState همزمان در effect ممنوع (lint)
    const t = setTimeout(() => {
      setDebouncedQuery(query)
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  React.useEffect(() => {
    // `all=1`: بیمارِ لاینِ بایگانی‌شده هم باید نام لاینش را نشان دهد و با
    // همان فیلتر پیدا شود. فرمِ ساختِ پرونده پایین‌تر فقط لاین فعال می‌چیند
    apiFetch<Line[]>("/api/v1/lines?all=1")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  const reload = React.useCallback(() => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    setError("")
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (debouncedQuery) params.set("q", debouncedQuery)
    if (lineFilter !== ALL_LINES) params.set("line", lineFilter)
    if (fileFilter === "partial" || fileFilter === "complete") params.set("fileStatus", fileFilter)
    apiFetch<{ rows: PatientRow[]; total: number }>(`/api/v1/patients?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(({ rows, total }) => {
        if (controller.signal.aborted) return
        setRows(rows)
        setTotal(total)
        setUpdatedAt(new Date())
      })
      .catch((e: Error) => { if (!controller.signal.aborted) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
  }, [debouncedQuery, lineFilter, fileFilter, page])

  React.useEffect(() => {
    // Starting an external request deliberately clears stale/error UI immediately.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload()
    return () => requestRef.current?.abort()
  }, [reload])

  function savedView(save: boolean) {
    if (!session.preferenceKey) return
    const key = `vishnu:patients-view:${session.preferenceKey}`
    try {
      // Only a line filter: never persist patient names, phones or search text.
      if (save) { localStorage.setItem(key, lineFilter); toast.success("نمای لاین ذخیره شد؛ متن جست‌وجو ذخیره نمی‌شود") }
      else {
        const value = localStorage.getItem(key)
        if (!value) { toast.error("هنوز نمایی ذخیره نشده است"); return }
        if (value !== ALL_LINES && value !== "none" && !lines.some((line) => line.id === value)) { toast.error("لاین ذخیره‌شده در دسترس نیست"); return }
        setLineFilter(value); setQuery(""); setPage(1)
      }
    } catch { toast.error("ذخیره‌سازی مرورگر در دسترس نیست") }
  }

  const lineName = (id: string | null) =>
    id ? (lines.find((l) => l.id === id)?.name ?? "—") : "خود کلینیک"
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow={total ? `${toPersianDigits(String(total))} پرونده` : undefined}
        title="بیماران"
      >
        {/* ساختِ پرونده از `v1.36` بدونِ نقش `line` است (گاردِ واقعی همان
            فهرستِ نقشِ `POST /patients`؛ این‌جا فقط دکمهٔ همیشه‌`403` پنهان
            می‌شود). راهِ لاین برای مراجعِ تازه «معرفی به منشی» است. */}
        {session.role !== "line" && (
          <PatientCreateDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            owningLines={lines.filter((l) => l.ownsClients && l.active)}
            providers={providers}
            prefill={createPrefill}
            onCreated={(id) => {
              router.push(`/patients/${id}`)
            }}
          />
        )}
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label="جست‌وجوی بیماران"
          placeholder="جست‌وجوی نام یا کد یا تلفن"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="sm:max-w-xs"
        />
        <Select
          value={lineFilter}
          onValueChange={(v) => {
            setLineFilter(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="sm:w-48">
            <SelectValue placeholder="همه لاین‌ها" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_LINES}>همه لاین‌ها</SelectItem>
            <SelectItem value="none">بیماران کلینیک (بدون لاین)</SelectItem>
            {lines.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={fileFilter}
          onValueChange={(v) => {
            setFileFilter(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="sm:w-44" aria-label="وضعیت پرونده">
            <SelectValue placeholder="وضعیت پرونده" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_FILE}>همه پرونده‌ها</SelectItem>
            <SelectItem value="partial">{PARTIAL_FILE_LABEL}</SelectItem>
            <SelectItem value="complete">کامل</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={loading} onClick={reload}>به‌روزرسانی</Button>
        <Button variant="ghost" size="sm" onClick={() => savedView(true)}>ذخیرهٔ لاین</Button>
        <Button variant="ghost" size="sm" onClick={() => savedView(false)}>نمای ذخیره‌شده</Button>
        <span role="status" className="text-xs text-muted-foreground">{loading ? "در حال دریافت…" : updatedAt ? `آخرین دریافت موفق: ${updatedAt.toLocaleTimeString("fa-IR", { timeZone: "Asia/Tehran" })}` : ""}</span>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error} — برای دریافت دوباره «به‌روزرسانی» را بزنید.</p>}

      {error ? null : loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border bg-card">
          <EmptyState
            icon={Users}
            action={canReceive ? { label: "ثبت پروندهٔ تازه", href: "/flow?tab=reception" } : undefined}
          >
            بیماری یافت نشد
          </EmptyState>
        </div>
      ) : (
        // ردیف کارتی به‌جای جدول — همان زبان بصری پذیرش و پیگیری
        <ListCard>
          {rows.map((p) => (
            <ListRow
              key={p.id}
              onClick={() => router.push(`/patients/${p.id}`)}
              initial={p.name.slice(0, 1)}
              title={p.name}
              // کد و تلفن با ارقام لاتین می‌مانند — منشی همان‌طور که در اکسل و
              // روی پرونده نوشته شده می‌خواندشان و جست‌وجو هم لاتین است
              subtitle={
                <span dir="ltr">
                  {p.code} · {maskPhone(p.phone)}
                </span>
              }
            >
              {p.fileStatus === "partial" && (
                <StatusPill tone="amber">{PARTIAL_FILE_LABEL}</StatusPill>
              )}
              <span className="hidden text-[11.5px] text-muted-foreground sm:block">
                {lineName(p.originLineId)}
              </span>
              <span className="hidden w-24 text-start text-[11px] text-muted-foreground sm:block">
                {formatJalali(p.createdAt)}
              </span>
            </ListRow>
          ))}
        </ListCard>
      )}

      {total > PAGE_SIZE && (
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
    </div>
  )
}

function PatientCreateDialog({
  open,
  onOpenChange,
  owningLines,
  providers,
  prefill,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  owningLines: Line[]
  providers: Provider[]
  prefill?: { name: string; phone: string }
  onCreated: (id: string) => void
}) {
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  /** اختیاری — همان الگوی ویرایش؛ ذخیرهٔ تاریخ، نه سن */
  const [birthDate, setBirthDate] = React.useState<Date | null>(null)
  const [ownerId, setOwnerId] = React.useState(CLINIC_OWNER)
  const [ownerProviderId, setOwnerProviderId] = React.useState(NO_PROVIDER)
  // بدون پیش‌فرض: پیش‌فرض یعنی همه روی همان یکی می‌مانند و ستون بی‌خاصیت می‌شود
  const [source, setSource] = React.useState("")
  const [sourceError, setSourceError] = React.useState<string | null>(null)
  const [custom, setCustom] = React.useState<Record<string, unknown>>({})
  const [defs, setDefs] = React.useState<CustomFieldDef[]>([])
  const [pending, setPending] = React.useState(false)
  /** جلوی دوبار کلیک قبل از commit شدن `pending` */
  const submittingRef = React.useRef(false)
  const prefillName = prefill?.name ?? ""
  const prefillPhone = prefill?.phone ?? ""
  const prefillKey = open ? `${prefillName}\0${prefillPhone}` : null
  const [appliedPrefill, setAppliedPrefill] = React.useState<string | null>(null)
  if (prefillKey !== appliedPrefill) {
    setAppliedPrefill(prefillKey)
    if (prefillKey !== null) {
      if (prefillName) setName(prefillName)
      if (prefillPhone) setPhone(prefillPhone)
    }
  }

  React.useEffect(() => {
    if (!open) return
    let dropped = false
    apiFetch<CustomFieldDef[]>("/api/v1/custom-fields?entity=patient")
      .then((defs) => {
        if (!dropped) setDefs(defs)
      })
      .catch((e: Error) => {
        if (!dropped) toast.error(e.message)
      })
    return () => {
      dropped = true
    }
  }, [open, prefill?.name, prefill?.phone])

  // ارائه‌دهنده‌های همان لاین — تعویض لاین انتخاب قبلی را بی‌اعتبار می‌کند
  const lineProviders = ownerId === CLINIC_OWNER ? [] : providers.filter((p) => p.lineId === ownerId)

  function pickOwner(id: string) {
    setOwnerId(id)
    setOwnerProviderId(NO_PROVIDER)
  }

  function reset() {
    setName("")
    setPhone("")
    setBirthDate(null)
    setOwnerId(CLINIC_OWNER)
    setOwnerProviderId(NO_PROVIDER)
    setSource("")
    setSourceError(null)
    setCustom({})
  }

  // مشتریِ لاینِ مالک از بازاریابیِ کلینیک نیامده — نه پرسیده می‌شود نه سرنخ
  // می‌سازد (تصمیم مالک ۲۰۲۶-۰۸-۱۵)
  const clinicOwned = ownerId === CLINIC_OWNER

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current || pending) return
    if (clinicOwned && !source) {
      setSourceError("طریقه آشنایی را انتخاب کنید")
      return
    }
    setSourceError(null)
    submittingRef.current = true
    setPending(true)
    try {
      const row = await apiFetch<{ id: string }>("/api/v1/patients", {
        method: "POST",
        body: {
          name,
          phone: phone || undefined,
          // تاریخ‌فقط محلی — بدون شیفت UTC (همان toIsoDateOnly ویرایش)
          ...(birthDate ? { birthDate: toIsoDateOnly(birthDate) } : {}),
          // «خود کلینیک» یعنی بدون مالک شخصی — کد `C` می‌گیرد
          originLineId: ownerId === CLINIC_OWNER ? null : ownerId,
          originProviderId: ownerProviderId === NO_PROVIDER ? null : ownerProviderId,
          source: clinicOwned ? source : undefined,
          custom,
        },
      })
      toast.success("بیمار ثبت شد")
      onOpenChange(false)
      reset()
      onCreated(row.id)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      submittingRef.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        onOpenChange(next)
      }}
    >
      <DialogTrigger asChild>
        <Button>بیمار جدید</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" aria-busy={pending || undefined}>
        <DialogHeader>
          <DialogTitle>بیمار جدید</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <fieldset disabled={pending} className="contents">
          <div className="space-y-1.5">
            <Label htmlFor="p-name">نام</Label>
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-phone">تلفن</Label>
            <Input
              id="p-phone"
              dir="ltr"
              className="text-right"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            {/* تاریخ تولد ذخیره می‌شود، نه سن — عددِ سن هر سال کهنه می‌شود */}
            <Label htmlFor="p-birth">تاریخ تولد</Label>
            <JalaliDatePicker id="p-birth" value={birthDate} onChange={setBirthDate} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-owner">مالکیت اولیه</Label>
            <Select value={ownerId} onValueChange={pickOwner}>
              <SelectTrigger id="p-owner" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CLINIC_OWNER}>خود کلینیک</SelectItem>
                {/* فقط لاین‌های دارای مالکیت مستقل — بقیه مشتری‌شان مال کلینیک است */}
                {owningLines.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              این مشتری سری اول از طرف کدام لاین آمده — حرف کد پرونده از همین ساخته می‌شود.
              مشتریِ لاین مالک، وقتی خدمت همان لاین را بگیرد، صددرصد سهم همان لاین است.
            </p>
          </div>
          {/* بعد از «مالکیت» می‌آید چون به همان وابسته است — مشتریِ لاینِ مالک
              از بازاریابیِ کلینیک نیامده، پس نه پرسیده می‌شود نه سرنخ می‌سازد.
              `required` بومی روی Radix پیام انگلیسی مرورگر می‌دهد — اعتبار فارسی خودمان. */}
          {clinicOwned && (
            <div className="space-y-1.5">
              <Label htmlFor="p-source">طریقه آشنایی</Label>
              <Select
                value={source}
                onValueChange={(v) => {
                  setSource(v)
                  setSourceError(null)
                }}
              >
                <SelectTrigger
                  id="p-source"
                  className="w-full"
                  aria-invalid={sourceError ? true : undefined}
                  aria-describedby={sourceError ? "p-source-error" : undefined}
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
                <p id="p-source-error" role="alert" className="text-xs text-destructive">
                  {sourceError}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  همین‌جا یک سرنخِ «تبدیل‌شده» ثبت می‌شود، پس داشبورد بازاریابی می‌فهمد این بیمار از
                  کجا آمده.
                  {source === "referral" && " نامِ معرف را در فیلد «منبع ارجاع» پایین بنویسید."}
                </p>
              )}
            </div>
          )}
          {/* حرف دومِ کد؛ فقط وقتی لاین بیش از یک ارائه‌دهنده دارد معنا دارد */}
          {lineProviders.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="p-owner-provider">ارائه‌دهندهٔ مالک</Label>
              <Select value={ownerProviderId} onValueChange={setOwnerProviderId}>
                <SelectTrigger id="p-owner-provider" className="w-full">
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
              <p className="text-xs text-muted-foreground">
                حرف دوم کد پرونده — مثلاً <span dir="ltr">FM</span> یعنی فیشالِ محمدی.
              </p>
            </div>
          )}
          <CustomFieldsForm defs={defs} values={custom} onChange={setCustom} />
          </fieldset>
          <DialogFooter>
            <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  در حال ثبت…
                </>
              ) : (
                "ثبت"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
