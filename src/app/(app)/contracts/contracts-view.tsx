"use client"

import * as React from "react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { dayWindow } from "@/lib/appointment"
import { formatJalali, toIsoDateOnly } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { formatRial } from "@/components/money"
import { useCan } from "@/components/session-context"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

type Provider = { id: string; name: string }
type RuleType =
  | "rent"
  | "sales_pct"
  | "profit_pct"
  | "fixed_rent"
  | "service_pct"
  | "referral_pct"
  | "profit_split_after_cost"
  | "rent_plus_referral_pct"
type LocationContext = "in_office" | "hospital" | "visit"
type Contract = {
  id: string
  providerId: string
  ruleType: RuleType
  rate: number
  rentAmount: number | null
  serviceCategory: string | null
  categoryId: string | null
  locationContext: LocationContext | null
  effectiveFrom: string
  effectiveTo: string | null
}

const ALL = "all"
const NONE = "none"

/**
 * مرزِ قرارداد نیمه‌شبِ تهران است، نه لحظهٔ کلیک: شروعِ «امروز ساعت ۱۵»
 * خدمت‌های صبحِ همان روز را بی‌قرارداد می‌گذاشت. `end` یعنی آن روز هم شامل است.
 */
const dayEdge = (d: Date, edge: "start" | "end") => {
  const w = dayWindow(toIsoDateOnly(d))!
  return (edge === "start" ? w.from : w.to).toISOString()
}

/** ۱۰۰ − ۳۳٫۳۳ در ممیز شناور ۶۶٫۶۷۰۰۰۰۰۰۰۰۰۰۰۱ می‌دهد؛ متن راهنما تمیز بماند */
const round2 = (n: number) => Math.round(n * 100) / 100
/**
 * ⚠️ هر درصدی در این صفحه **سهم کلینیک** است (تصمیم مالک ۲۰۲۶-۰۸-۱۷).
 * برچسب‌ها عمداً این را می‌گویند، وگرنه همان اشتباهی تکرار می‌شود که ۴۰٪
 * تاجداری را وارونه نشانده بود.
 */
const RULE_LABELS: Record<RuleType, string> = {
  rent: "اجاره ماهانه",
  sales_pct: "درصد فروش (سهم کلینیک)",
  profit_pct: "درصد سود پس از مواد (سهم کلینیک)",
  fixed_rent: "اجاره ثابت (قدیمی)",
  service_pct: "درصد خدمت (قدیمی)",
  referral_pct: "درصد ارجاع (منسوخ)",
  profit_split_after_cost: "تقسیم سود پس از هزینه (قدیمی)",
  rent_plus_referral_pct: "اجاره و درصد ارجاع (قدیمی)",
}

/** توضیح یک‌خطی هر قاعده */
const RULE_HINTS: Record<RuleType, string> = {
  rent: "فقط اجارهٔ ماهانه یک‌بار در ماه. بدون درصد روی خدمات.",
  sales_pct:
    "درصد روی (فروش − تخفیف مشترک). مواد از پایهٔ درصد کم نمی‌شود. چند قرارداد فقط با دامنهٔ دستهٔ غیرهم‌پوشان.",
  profit_pct:
    "درصد روی (فروش − تخفیف مشترک − مواد) به‌صورت جمع ماهانه. لاین ownsClients مشتری خودش را معاف می‌کند.",
  fixed_rent: "قدیمی — به «اجاره ماهانه» مهاجرت می‌شود.",
  service_pct: "قدیمی — به «درصد فروش» مهاجرت می‌شود.",
  referral_pct: "منسوخ — در تسویه هیچ اثری ندارد.",
  profit_split_after_cost: "قدیمی — به «درصد سود» مهاجرت می‌شود.",
  rent_plus_referral_pct: "قدیمی — به اجاره + درصد فروش شکسته می‌شود.",
}

/** گزینه‌های ساخت قرارداد — مدل LAZ-67 */
const CREATABLE_RULES: RuleType[] = ["rent", "sales_pct", "profit_pct"]
const LOCATION_LABELS: Record<LocationContext, string> = {
  in_office: "مطب",
  hospital: "بیمارستان",
  visit: "ویزیت",
}

export function ContractsView() {
  // صفحه برای `sales` هم باز است (فهرست نقشِ `GET /contracts`) ولی ساخت و
  // پایان‌دادن فقط `management` است — بدون این، فروش دکمه را می‌دید و `403`
  // می‌گرفت
  const canManage = useCan("management")
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [providerFilter, setProviderFilter] = React.useState(ALL)
  const [contracts, setContracts] = React.useState<Contract[]>([])
  const [dialogOpen, setDialogOpen] = React.useState(false)

  const reload = React.useCallback(() => {
    const qs = providerFilter === ALL ? "" : `?provider=${providerFilter}`
    apiFetch<Contract[]>(`/api/v1/contracts${qs}`)
      .then(setContracts)
      .catch((e: Error) => toast.error(e.message))
  }, [providerFilter])

  React.useEffect(() => {
    apiFetch<{ rows: Provider[] } | Provider[]>("/api/v1/providers")
      .then((r) => setProviders(Array.isArray(r) ? r : r.rows))
      .catch((e: Error) => toast.error(e.message))
  }, [])

  React.useEffect(() => {
    reload()
  }, [reload])

  const providerName = (id: string) => providers.find((p) => p.id === id)?.name ?? "—"

  const [ending, setEnding] = React.useState<Contract | null>(null)
  const [endDay, setEndDay] = React.useState<Date | null>(new Date())
  /** ویرایش مبلغ (۲۰۲۶-۰۹-۳۰): نرخ، و برای «اجاره و درصد ارجاع» اجارهٔ ماهانه */
  const [editing, setEditing] = React.useState<Contract | null>(null)
  const [editRate, setEditRate] = React.useState("")
  const [editPending, setEditPending] = React.useState(false)

  function openEdit(c: Contract) {
    setEditRate(String(c.rate))
    setEditing(c)
  }

  async function saveEdit() {
    if (!editing) return
    const body: { rate?: number } = {}
    const rate = Number(editRate)
    if (editRate !== "" && rate !== editing.rate) body.rate = rate
    if (!Object.keys(body).length) return setEditing(null)
    setEditPending(true)
    try {
      await apiFetch(`/api/v1/contracts/${editing.id}`, { method: "PATCH", body })
      toast.success("قرارداد ویرایش شد")
      setEditing(null)
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEditPending(false)
    }
  }

  /** آخرین روزِ قرارداد (شامل) — پایان‌دادن دیگر یک کلیکِ بی‌تأیید روی «همین لحظه» نیست */
  async function endContract() {
    if (!ending || !endDay) return
    try {
      await apiFetch(`/api/v1/contracts/${ending.id}`, {
        method: "PATCH",
        body: { effectiveTo: dayEdge(endDay, "end") },
      })
      toast.success("قرارداد پایان یافت")
      setEnding(null)
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  /**
   * حذف، برای قراردادی که **نباید ثبت می‌شد** (۲۰۲۶-۰۸-۱۸). سرور اگر در بازهٔ
   * قرارداد خدمتی ثبت شده باشد `409` می‌دهد و می‌گوید به‌جای حذف تاریخ پایان
   * بگذارید — تاریخچهٔ قراردادی که واقعاً اجرا شده نباید پاک شود.
   */
  async function removeContract(c: Contract) {
    if (!window.confirm(`قرارداد ${providerName(c.providerId)} حذف شود؟`)) return
    try {
      await apiFetch(`/api/v1/contracts/${c.id}`, { method: "DELETE" })
      toast.success("قرارداد حذف شد")
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div className="flex flex-col">
      <PageHeader title="قراردادها">
          <Select value={providerFilter} onValueChange={setProviderFilter}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="همه ارائه‌دهنده‌ها" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>همه ارائه‌دهنده‌ها</SelectItem>
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canManage && (
            <ContractDialog open={dialogOpen} onOpenChange={setDialogOpen} providers={providers} onSaved={reload} />
          )}
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">

      {contracts.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">قراردادی ثبت نشده است</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ارائه‌دهنده</TableHead>
                <TableHead>نوع</TableHead>
                <TableHead>اجاره / سهم کلینیک</TableHead>
                <TableHead>دسته</TableHead>
                <TableHead>محل</TableHead>
                <TableHead>از</TableHead>
                <TableHead>تا</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {contracts.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>{providerName(c.providerId)}</TableCell>
                  <TableCell>{RULE_LABELS[c.ruleType]}</TableCell>
                  <TableCell>
                    {c.ruleType === "rent" || c.ruleType === "fixed_rent" ? (
                      formatRial(c.rate)
                    ) : c.ruleType === "rent_plus_referral_pct" ? (
                      <>
                        {formatRial(c.rentAmount ?? 0)}
                        <span className="block text-[11px] text-muted-foreground">
                          ارجاعی: کلینیک ٪{toPersianDigits(String(c.rate))} · ارائه‌دهنده ٪
                          {toPersianDigits(String(round2(100 - c.rate)))}
                        </span>
                      </>
                    ) : (
                      <>
                        ٪{toPersianDigits(String(c.rate))}
                        <span className="block text-[11px] text-muted-foreground">
                          ارائه‌دهنده ٪{toPersianDigits(String(round2(100 - c.rate)))}
                        </span>
                      </>
                    )}
                  </TableCell>
                  <TableCell>{c.serviceCategory ?? "—"}</TableCell>
                  <TableCell>{c.locationContext ? LOCATION_LABELS[c.locationContext] : "—"}</TableCell>
                  <TableCell>{formatJalali(c.effectiveFrom)}</TableCell>
                  <TableCell>{c.effectiveTo ? formatJalali(c.effectiveTo) : "باز"}</TableCell>
                  <TableCell>
                    {canManage && (
                      <span className="flex items-center gap-1">
                        {c.ruleType !== "referral_pct" && (
                          <Button variant="ghost" size="sm" onClick={() => openEdit(c)}>
                            ویرایش
                          </Button>
                        )}
                        {!c.effectiveTo && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEndDay(new Date())
                              setEnding(c)
                            }}
                          >
                            پایان
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-status-canceled-fg"
                          onClick={() => removeContract(c)}
                        >
                          حذف
                        </Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      </div>
      <Dialog open={ending !== null} onOpenChange={(o) => !o && setEnding(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>پایان قرارداد {ending ? providerName(ending.providerId) : ""}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="c-end">آخرین روز قرارداد</Label>
            <JalaliDatePicker id="c-end" value={endDay} onChange={setEndDay} />
            <p className="text-[11px] text-muted-foreground">
              خدمت‌های همین روز هنوز با این قرارداد حساب می‌شوند. اجارهٔ ماهِ پایان کامل می‌ماند.
            </p>
          </div>
          <DialogFooter>
            <Button onClick={endContract} disabled={!endDay}>
              پایان قرارداد
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && !editPending && setEditing(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>ویرایش قرارداد {editing ? providerName(editing.providerId) : ""}</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="flex flex-col gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="c-edit-rate">
                  {editing.ruleType === "rent" || editing.ruleType === "fixed_rent"
                    ? "اجاره ماهانه (ریال)"
                    : "سهم کلینیک (درصد)"}
                </Label>
                <Input
                  id="c-edit-rate"
                  type="number"
                  dir="ltr"
                  min={0}
                  max={
                    editing.ruleType === "rent" || editing.ruleType === "fixed_rent"
                      ? undefined
                      : 100
                  }
                  step={
                    editing.ruleType === "rent" || editing.ruleType === "fixed_rent" ? 1 : 0.01
                  }
                  value={editRate}
                  onChange={(e) => setEditRate(e.target.value)}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                مبلغ تازه از همین لحظه در تسویه‌های باز حساب می‌شود؛ اگر ماهی از این قرارداد
                بسته شده باشد، سرور تغییر را رد می‌کند.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button onClick={saveEdit} disabled={editPending}>
              {editPending ? "در حال ذخیره…" : "ذخیره"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const RULE_OPTIONS = CREATABLE_RULES.map((r) => [r, RULE_LABELS[r]] as [RuleType, string])
const LOCATION_OPTIONS = Object.entries(LOCATION_LABELS) as [LocationContext, string][]

function ContractDialog({
  open,
  onOpenChange,
  providers,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  providers: Provider[]
  onSaved: () => void
}) {
  const [providerId, setProviderId] = React.useState("")
  const [ruleType, setRuleType] = React.useState<RuleType>("sales_pct")
  const [rate, setRate] = React.useState("")
  const [serviceCategory, setServiceCategory] = React.useState(NONE)
  const [locationContext, setLocationContext] = React.useState(NONE)
  const [effectiveFrom, setEffectiveFrom] = React.useState<Date | null>(new Date())
  const [categories, setCategories] = React.useState<string[]>([])
  const [pending, setPending] = React.useState(false)

  const isRent = ruleType === "rent" || ruleType === "fixed_rent"
  const scoped = ruleType === "sales_pct" || ruleType === "profit_pct"
  // فقط برای متن راهنما — عددِ نامعتبر یا خارج از بازه راهنما نمی‌گیرد
  const parsedRate = Number(rate)
  const rateNumber =
    rate !== "" && Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 100
      ? parsedRate
      : null

  // دسته آزاد تایپ نمی‌شود — یک غلط املایی یعنی قراردادی که هیچ رکوردی را نمی‌گیرد
  React.useEffect(() => {
    // `all=1`: این‌جا **واژگانِ دسته** لازم است نه فهرست فروختنی. قراردادها و
    // رکوردهای گذشته هنوز دستهٔ خدمتِ بایگانی‌شده را حمل می‌کنند و بدون این،
    // آن دسته از فهرست می‌افتاد و قاعدهٔ کمیسیونش دوباره ساختنی نبود
    apiFetch<{ category: string | null }[]>("/api/v1/services?all=1")
      .then((rows) => setCategories([...new Set(rows.map((s) => s.category).filter((c): c is string => !!c))]))
      .catch(() => {})
  }, [])

  function reset() {
    setProviderId("")
    setRuleType("sales_pct")
    setRate("")
    setServiceCategory(NONE)
    setLocationContext(NONE)
    setEffectiveFrom(new Date())
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!providerId) {
      toast.error("ارائه‌دهنده را انتخاب کنید")
      return
    }
    if (!effectiveFrom) {
      toast.error("تاریخ شروع را انتخاب کنید")
      return
    }
    setPending(true)
    try {
      await apiFetch("/api/v1/contracts", {
        method: "POST",
        body: {
          providerId,
          ruleType,
          rate: Number(rate),
          serviceCategory: !scoped || serviceCategory === NONE ? undefined : serviceCategory,
          locationContext: !scoped || locationContext === NONE ? undefined : locationContext,
          effectiveFrom: dayEdge(effectiveFrom, "start"),
        },
      })
      toast.success("قرارداد ثبت شد")
      onOpenChange(false)
      reset()
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>قرارداد جدید</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>قرارداد جدید</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="c-provider">ارائه‌دهنده</Label>
            <Select value={providerId} onValueChange={setProviderId}>
              <SelectTrigger id="c-provider" className="w-full">
                <SelectValue placeholder="انتخاب کنید" />
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-rule">نوع قرارداد</Label>
            <Select value={ruleType} onValueChange={(v) => setRuleType(v as RuleType)}>
              <SelectTrigger id="c-rule" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RULE_OPTIONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">{RULE_HINTS[ruleType]}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-rate">
              {isRent ? "اجاره ماهانه (ریال)" : "سهم کلینیک (درصد)"}
            </Label>
            <Input
              id="c-rate"
              type="number"
              dir="ltr"
              min={0}
              max={isRent ? undefined : 100}
              step={isRent ? 1 : 0.01}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              required
            />
            <p className="text-[11px] text-muted-foreground">
              {isRent
                ? "قلم ماهانه به نفع کلینیک. می‌توانید جداگانه یک یا چند قرارداد درصدی با دامنهٔ دسته بسازید."
                : `عددی که می‌نویسید سهم کلینیک است${
                    rateNumber === null ? "" : ` — یعنی ارائه‌دهنده ٪${toPersianDigits(String(round2(100 - rateNumber)))} می‌گیرد`
                  }. چند درصد فقط با دامنهٔ دستهٔ غیرهم‌پوشان.`}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-from">تاریخ شروع</Label>
            <JalaliDatePicker id="c-from" value={effectiveFrom} onChange={setEffectiveFrom} />
          </div>
          {/* سرور دسته و محل را فقط برای این دو نوع می‌پذیرد؛ نشان‌دادنش روی
              «اجاره و درصد ارجاع» فقط خطای ۴۰۰ می‌ساخت */}
          {scoped && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="c-category">دسته خدمت (همه = بدون فیلتر)</Label>
                <Select value={serviceCategory} onValueChange={setServiceCategory}>
                  <SelectTrigger id="c-category" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>همه</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-location">محل (خالی = همه)</Label>
                <Select value={locationContext} onValueChange={setLocationContext}>
                  <SelectTrigger id="c-location" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>همه</SelectItem>
                    {LOCATION_OPTIONS.map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : "ثبت"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
