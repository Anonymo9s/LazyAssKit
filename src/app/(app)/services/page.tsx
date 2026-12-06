"use client"

// صفحهٔ خدمات = خودِ کارت `5b`.
//
// از روی کارت پورت شده: سربرگ تمام‌عرض، کلید واحدهای کلینیک، و زیرش جدول خدمت
// کنار **پانل همیشه‌روی‌صفحهٔ** نسخهٔ مصرف (در طرح دیالوگ نیست).
// «ارائه‌دهنده‌ها» کارتی در طرح ندارد، پس با الگوهای مشترک زیر همان می‌نشیند.
import * as React from "react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { toPersianDigits } from "@/lib/digits"
import { useCan } from "@/components/session-context"
import { RecipePanel } from "./recipe-panel"
import { ServicesOrganizer, type CategoryRow } from "./services-organizer"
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

type Line = { id: string; code: string; name: string; ownsClients: boolean; active: boolean; recallsEnabled: boolean }
type PricingModel = "per_unit" | "per_area" | "per_session" | "fixed"
type Service = {
  id: string
  lineId: string
  name: string
  category: string | null
  categoryId: string | null
  pricingModel: PricingModel
  defaultPrice: number
  durationMin: number | null
  touchUpDays: number | null
  repeatDays: number | null
  active: boolean
  /** لاینِ خدمت بایگانی است؟ خدمتِ فعالِ لاینِ بایگانی هم انتخاب‌شدنی نیست */
  lineActive: boolean
}
type Provider = { id: string; name: string; lineId: string | null; type: string; code: string | null }
type RecipeLine = { itemId: string; qty: number; name: string; unit: string }

const ALL_LINES = "all"
const PRICING_LABELS: Record<PricingModel, string> = {
  per_unit: "واحدی",
  per_area: "بر اساس متراژ",
  per_session: "جلسه‌ای",
  fixed: "ثابت",
}

export default function ServicesPage() {
  // همان فهرست نقشِ `POST /services`، `PATCH /services/[id]` و `POST /providers`.
  // برای فروش و لاین دیده می‌شد و روی ذخیره `403` می‌داد — و «خدمات» برخلاف
  // بقیهٔ این صفحه‌ها در منوی **همهٔ** نقش‌ها هست
  const canManage = useCan("management")
  // نسخهٔ مصرف فهرست نقشِ خودش را دارد (`PUT /services/[id]/recipe`)
  const canEditRecipe = useCan("management", "secretary")
  const [selected, setSelected] = React.useState<Service | null>(null)
  const [lines, setLines] = React.useState<Line[]>([])
  const [lineFilter, setLineFilter] = React.useState(ALL_LINES)
  const [services, setServices] = React.useState<Service[]>([])
  const [categories, setCategories] = React.useState<CategoryRow[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [recipes, setRecipes] = React.useState<Record<string, RecipeLine[]>>({})
  const [serviceDialogOpen, setServiceDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Service | null>(null)
  const [providerDialogOpen, setProviderDialogOpen] = React.useState(false)
  const [editingProvider, setEditingProvider] = React.useState<Provider | null>(null)
  const [editingLine, setEditingLine] = React.useState<Line | null>(null)
  /** ساخت لاین تازه (۲۰۲۶-۰۸-۱۸) — همان دیالوگ، با `editing = null` */
  const [creatingLine, setCreatingLine] = React.useState(false)

  // این تنها صفحه‌ای است که خدمت و لاینِ **بایگانی‌شده** را هم می‌خواهد: جای
  // بایگانی‌کردن و برگرداندن همین‌جاست. بقیهٔ فرم‌ها پیش‌فرضِ سرور را می‌گیرند
  // که فقط فعال‌هاست.
  const reloadServices = React.useCallback(() => {
    // بایگانی‌شده‌ها فقط برای مدیریت: کارِ برگرداندن دستِ اوست. بقیهٔ نقش‌ها
    // همان فهرست فعالی را می‌بینند که در فرم‌هایشان هم انتخاب‌شدنی است
    const params = [canManage ? "all=1" : "", lineFilter === ALL_LINES ? "" : `line=${lineFilter}`]
      .filter(Boolean)
      .join("&")
    apiFetch<Service[]>(`/api/v1/services${params ? `?${params}` : ""}`)
      .then(setServices)
      .catch((e: Error) => toast.error(e.message))
  }, [lineFilter, canManage])

  const reloadProviders = React.useCallback(() => {
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  const reloadCategories = React.useCallback(() => {
    apiFetch<CategoryRow[]>("/api/v1/service-categories")
      .then(setCategories)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  const reloadLines = React.useCallback(() => {
    apiFetch<Line[]>(canManage ? "/api/v1/lines?all=1" : "/api/v1/lines")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
  }, [canManage])

  React.useEffect(() => {
    reloadLines()
    reloadProviders()
    reloadCategories()
  }, [reloadLines, reloadProviders, reloadCategories])

  React.useEffect(() => {
    reloadServices()
  }, [reloadServices])

  // ستون «نسخهٔ مصرف» جدول خلاصهٔ نسخه را می‌خواهد. همهٔ نسخه‌ها با **یک**
  // درخواست می‌آیند (فاز ۵) — پیش‌تر به‌ازای هر خدمت یک درخواست بود.
  const loadRecipes = React.useCallback(() => {
    apiFetch<Record<string, RecipeLine[]>>("/api/v1/services/recipes")
      .then(setRecipes)
      .catch(() => {})
  }, [])
  React.useEffect(loadRecipes, [loadRecipes])

  const lineName = (id: string) => lines.find((l) => l.id === id)?.name ?? "—"
  const filterLabel = lineFilter === ALL_LINES ? "همهٔ لاین‌ها" : lineName(lineFilter)
  const usable = (s: Service) => s.active && s.lineActive
  const activeCount = services.filter(usable).length
  const archivedCount = services.length - activeCount

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b bg-card px-[26px] py-[22px]">
        <div>
          <div className="text-[12.5px] text-muted-foreground">
            {/* شمار، خدمتِ **فعال** است — بایگانی‌شده‌ها جدا شمرده می‌شوند */}
            {filterLabel} · {toPersianDigits(String(activeCount))} خدمت
            {archivedCount > 0 && ` · ${toPersianDigits(String(archivedCount))} بایگانی`}
          </div>
          <h1 className="mt-[3px] text-[24px] font-medium">خدمات</h1>
        </div>
        {canManage && (
        <ServiceDialog
          // فرم با هر خدمت از نو ساخته می‌شود — مقداردهی اولیه بدون
          // `setState` داخل `effect`
          key={editing?.id ?? "new"}
          open={serviceDialogOpen}
          onOpenChange={(o) => {
            setServiceDialogOpen(o)
            if (!o) setEditing(null)
          }}
          editing={editing}
          lines={lines}
          categories={categories}
          onSaved={(closed) => {
            reloadServices()
            reloadCategories()
            // خدمتِ حذف‌شده نباید در پانل نسخه باز بماند
            if (closed && selected?.id === closed) setSelected(null)
          }}
        />
        )}
      </header>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        {/* واحدهای کلینیک — در بوم طرح سایدبارِ خودِ کارت است؛ اینجا چون سایدبار
            برنامه ناوبری است، همان کلید بخش‌بندی `5a` را می‌گیرد */}
        {/* لاینِ بایگانی‌شده تب ندارد — خدمتش با «همه» دیده می‌شود و در بخش
            «لاین‌ها» پایین صفحه برگشت‌پذیر است */}
        {/* محو لبه: چیپ‌ها از عرض موبایل بیرون می‌زدند و «کارشناس لاغری» به
            «کارن» می‌رسید بدون هیچ نشانه‌ای که ادامه دارد */}
        <div className="flex w-full gap-[6px] overflow-x-auto rounded-[12px] bg-muted p-[4px] lg:w-fit max-md:[mask-image:linear-gradient(to_left,transparent_0,black_14px,black_calc(100%-14px),transparent_100%)]">
          {[{ id: ALL_LINES, name: "همه" }, ...lines.filter((l) => l.active)].map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={lineFilter === l.id}
              onClick={() => {
                setLineFilter(l.id)
                setSelected(null)
              }}
              className={`flex-none rounded-[9px] px-[18px] py-[8px] text-[12.5px] transition-colors max-md:min-h-[44px] ${
                lineFilter === l.id
                  ? "bg-primary/20 font-medium text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {l.name}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-4 lg:flex-row">
          <ServicesOrganizer
            canManage={canManage}
            lines={lines}
            lineFilter={lineFilter}
            services={services}
            categories={categories}
            recipes={recipes}
            selectedId={selected?.id ?? null}
            onSelectService={setSelected}
            onEditService={(s) => {
              setEditing(s)
              setServiceDialogOpen(true)
            }}
            onCategoriesChange={setCategories}
            onServicesChange={setServices}
            onReload={() => {
              reloadCategories()
              reloadServices()
            }}
          />

          <RecipePanel
            canEdit={canEditRecipe}
            service={selected}
            onClose={() => setSelected(null)}
            // بدون این، بج «n قلم» جدول بعد از ذخیرهٔ نسخه کهنه می‌ماند. از سرور
            // دوباره خوانده می‌شود — نام خالیِ ساختگی در کش نمی‌نشیند (فاز ۵)
            onSaved={() => loadRecipes()}
          />
        </div>

        {/* ارائه‌دهنده‌ها — کارتی در طرح ندارد، با الگوی ردیف مشترک */}
        <section className="rounded-2xl border bg-card">
          <div className="flex items-center justify-between px-[18px] py-[15px]">
            <div className="text-[13.5px] font-medium">ارائه‌دهنده‌ها</div>
            {canManage && (
              <ProviderDialog
                // فرم با هر ارائه‌دهنده از نو ساخته می‌شود — مقداردهی اولیه بدون
                // `setState` داخل `effect`
                key={editingProvider?.id ?? "new"}
                open={providerDialogOpen}
                onOpenChange={(o) => {
                  setProviderDialogOpen(o)
                  if (!o) setEditingProvider(null)
                }}
                editing={editingProvider}
                lines={lines}
                onSaved={reloadProviders}
              />
            )}
          </div>
          <div className="flex flex-col gap-[7px] px-[18px] pb-[18px]">
            {providers.length === 0 ? (
              <p className="rounded-[12px] border border-dashed p-6 text-center text-[12px] text-muted-foreground">
                ارائه‌دهنده‌ای ثبت نشده است
              </p>
            ) : (
              providers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center gap-[12px] rounded-[12px] bg-muted px-[13px] py-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{p.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{p.type}</div>
                  </div>
                  {/* حرف کد مشتری — بی‌حرف یعنی مشتری‌هایش در استخر خود کلینیک */}
                  {p.code && (
                    <span
                      dir="ltr"
                      className="flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground"
                    >
                      {p.code}
                    </span>
                  )}
                  <span className="flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground">
                    {p.lineId ? lineName(p.lineId) : "بدون لاین"}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      aria-label={`ویرایش ${p.name}`}
                      onClick={() => {
                        setEditingProvider(p)
                        setProviderDialogOpen(true)
                      }}
                      className="flex-none rounded-[9px] px-[8px] py-[6px] text-[11.5px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground max-md:min-h-[44px] max-md:min-w-[44px] max-md:border"
                    >
                      ویرایش
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* لاین‌ها — ساخت از ۲۰۲۶-۰۸-۱۸ ممکن شد (پیش از آن فقط `seed`). حرف کد
            بعد از ساخت قفل است، چون در کدِ پرونده‌های صادرشده نشسته */}
        {canManage && (
          <section className="rounded-2xl border bg-card">
            <div className="flex items-center justify-between px-[18px] py-[15px]">
              <div className="text-[13.5px] font-medium">لاین‌ها</div>
              <Button
                variant="outline"
                size="sm"
                className="h-[34px] rounded-[10px] text-[12.5px]"
                onClick={() => setCreatingLine(true)}
              >
                لاین جدید
              </Button>
            </div>
            <div className="flex flex-col gap-[7px] px-[18px] pb-[18px]">
              {lines.length === 0 ? (
                <p className="rounded-[12px] border border-dashed p-6 text-center text-[12px] text-muted-foreground">
                  لاینی ثبت نشده است
                </p>
              ) : (
                lines.map((l) => (
                  <div
                    key={l.id}
                    className={`flex items-center gap-[12px] rounded-[12px] bg-muted px-[13px] py-[11px] ${
                      l.active ? "" : "opacity-60"
                    }`}
                  >
                    <span
                      dir="ltr"
                      className="flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground"
                    >
                      {l.code}
                    </span>
                    <div className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{l.name}</div>
                    {!l.active && (
                      <span className="flex-none rounded-full bg-card px-[10px] py-[4px] text-[11px] font-medium text-muted-foreground">
                        بایگانی
                      </span>
                    )}
                    {l.ownsClients && (
                      <span className="flex-none rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground">
                        مالک مشتری
                      </span>
                    )}
                    {!l.recallsEnabled && (
                      <span className="flex-none rounded-full bg-card px-[10px] py-[4px] text-[11px] font-medium text-muted-foreground">
                        بدون پیگیری
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`ویرایش ${l.name}`}
                      onClick={() => setEditingLine(l)}
                      className="flex-none rounded-[9px] px-[8px] py-[6px] text-[11.5px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground max-md:min-h-[44px] max-md:min-w-[44px] max-md:border"
                    >
                      ویرایش
                    </button>
                  </div>
                ))
              )}
            </div>
            {(editingLine || creatingLine) && (
              <LineDialog
                // فرم با هر لاین از نو ساخته می‌شود — مقداردهی اولیه بدون
                // `setState` داخل `effect`
                key={editingLine?.id ?? "new"}
                editing={editingLine}
                onClose={() => {
                  setEditingLine(null)
                  setCreatingLine(false)
                }}
                onSaved={reloadLines}
              />
            )}
          </section>
        )}
      </div>
    </div>
  )
}

const PRICING_OPTIONS = Object.entries(PRICING_LABELS) as [PricingModel, string][]

/**
 * فرم خدمت، دو حالته: ثبت تازه و ویرایش.
 *
 * `lineId` در حالت ویرایش **قفل** است — سرور هم همین را `400` می‌کند: جابه‌جایی
 * خدمت بین لاین‌ها تاریخچه و تسویه را خراب می‌کند.
 */
function ServiceDialog({
  open,
  onOpenChange,
  editing,
  lines,
  categories,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** خالی یعنی «خدمت جدید» */
  editing: Service | null
  lines: Line[]
  categories: CategoryRow[]
  /** شناسهٔ خدمتِ حذف‌شده را می‌دهد تا پانل نسخه‌اش باز نماند */
  onSaved: (deletedId?: string) => void
}) {
  // مقداردهی از `editing` با `key` در محل استفاده — نه `setState` داخل `effect`
  const [lineId, setLineId] = React.useState(editing?.lineId ?? "")
  const [name, setName] = React.useState(editing?.name ?? "")
  const [categoryId, setCategoryId] = React.useState(editing?.categoryId ?? "")
  const [pricingModel, setPricingModel] = React.useState<PricingModel>(
    editing?.pricingModel ?? "fixed",
  )
  const [defaultPrice, setDefaultPrice] = React.useState(
    editing ? String(editing.defaultPrice) : "",
  )
  const [durationMin, setDurationMin] = React.useState(
    editing?.durationMin ? String(editing.durationMin) : "",
  )
  const [touchUpDays, setTouchUpDays] = React.useState(
    editing?.touchUpDays ? String(editing.touchUpDays) : "",
  )
  const [repeatDays, setRepeatDays] = React.useState(
    editing?.repeatDays ? String(editing.repeatDays) : "",
  )
  const [pending, setPending] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!lineId) {
      toast.error("لاین را انتخاب کنید")
      return
    }
    setPending(true)
    try {
      // `null` نه `undefined`: پاک‌کردنِ یک سررسید باید واقعاً پاکش کند، و
      // `undefined` در `JSON` اصلاً فرستاده نمی‌شود یعنی «دست نزن»
      const optional = (v: string) => (v ? Number(v) : editing ? null : undefined)
      const body = {
        name,
        categoryId: categoryId || (editing ? null : undefined),
        pricingModel,
        defaultPrice: Number(defaultPrice),
        durationMin: optional(durationMin),
        touchUpDays: optional(touchUpDays),
        repeatDays: optional(repeatDays),
      }
      if (editing) {
        await apiFetch(`/api/v1/services/${editing.id}`, { method: "PATCH", body })
        toast.success("خدمت ویرایش شد")
      } else {
        await apiFetch("/api/v1/services", { method: "POST", body: { ...body, lineId } })
        toast.success("خدمت ثبت شد")
      }
      onOpenChange(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  async function onDelete() {
    if (!editing) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/services/${editing.id}`, { method: "DELETE" })
      toast.success("خدمت حذف شد")
      onOpenChange(false)
      onSaved(editing.id)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  /**
   * بایگانی — جانشینِ حذف برای خدمتی که یک‌بار به کار رفته و `FK` نمی‌گذارد
   * پاک شود. تاریخچه دست‌نخورده می‌ماند، خدمت فقط از فرم‌ها بیرون می‌رود.
   */
  async function toggleArchive() {
    if (!editing) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/services/${editing.id}`, {
        method: "PATCH",
        body: { active: !editing.active },
      })
      toast.success(editing.active ? "خدمت بایگانی شد" : "خدمت برگشت")
      onOpenChange(false)
      // پانل نسخهٔ خدمتِ بایگانی‌شده باز نماند
      onSaved(editing.active ? editing.id : undefined)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="accent" className="h-[38px] rounded-[10px] px-4 text-[13px]">
          + خدمت جدید
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش خدمت" : "خدمت جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="s-line">لاین</Label>
            <Select value={lineId} onValueChange={setLineId} disabled={!!editing}>
              <SelectTrigger id="s-line" className="w-full">
                <SelectValue placeholder="انتخاب کنید" />
              </SelectTrigger>
              <SelectContent>
                {/* ساختِ تازه فقط روی لاین فعال؛ در ویرایش لاین قفل است و باید
                    خودش را نشان دهد حتی اگر بایگانی شده باشد */}
                {(editing ? lines : lines.filter((l) => l.active)).map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {editing && (
              <p className="text-[11px] text-muted-foreground">
                لاین پس از ساخت عوض نمی‌شود — جابه‌جایی، تاریخچه و تسویه را خراب می‌کند.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-name">نام خدمت</Label>
            <Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-category">دسته</Label>
            <Select
              value={categoryId || " none"}
              onValueChange={(v) => setCategoryId(v === " none" ? "" : v)}
            >
              <SelectTrigger id="s-category" className="w-full">
                <SelectValue placeholder="بدون دسته" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value=" none">بدون دسته</SelectItem>
                {categories
                  .filter((c) => !c.lineId || c.lineId === lineId)
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-pricing">مدل قیمت‌گذاری</Label>
            <Select value={pricingModel} onValueChange={(v) => setPricingModel(v as PricingModel)}>
              <SelectTrigger id="s-pricing" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRICING_OPTIONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-price">قیمت پیش‌فرض (ریال)</Label>
            <Input
              id="s-price"
              type="number"
              dir="ltr"
              value={defaultPrice}
              onChange={(e) => setDefaultPrice(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="s-duration">مدت (دقیقه)</Label>
            <Input
              id="s-duration"
              type="number"
              dir="ltr"
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
            />
          </div>
          {/* دو سررسیدِ جدا (تصمیم مالک ۲۰۲۶-۰۸-۱۴): بوتاکس ترمیمِ ۱۰ روزه و
              تزریق دومِ ۱۸۰ روزه دارد. خالی یعنی این خدمت آن نوبت را ندارد */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="s-touch-up">نوبت ترمیم (روز)</Label>
              <Input
                id="s-touch-up"
                type="number"
                min={1}
                dir="ltr"
                placeholder="۱۰"
                value={touchUpDays}
                onChange={(e) => setTouchUpDays(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-repeat">نوبت تزریق دوم (روز)</Label>
              <Input
                id="s-repeat"
                type="number"
                min={1}
                dir="ltr"
                placeholder="۱۸۰"
                value={repeatDays}
                onChange={(e) => setRepeatDays(e.target.value)}
              />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            خالی یعنی این خدمت آن نوبت را ندارد. پیگیری ۷ روز پیش از سررسید روی میز پذیرش می‌آید.
          </p>
          <DialogFooter className={editing ? "sm:justify-between" : undefined}>
            {/* حذف برگشت‌ناپذیر است، پس یک گام تأیید دارد — و اگر خدمت جایی به
                کار رفته باشد سرور `409` می‌دهد و پیامش همان‌جا دیده می‌شود.
                بایگانی همان کارِ عملی را بدون حذف انجام می‌دهد و برگشت‌پذیر است */}
            {editing && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={toggleArchive}
              >
                {editing.active ? "بایگانی خدمت" : "برگرداندن از بایگانی"}
              </Button>
            )}
            {editing &&
              (confirmDelete ? (
                <div className="flex items-center gap-2">
                  <Button type="button" variant="destructive" size="sm" disabled={pending} onClick={onDelete}>
                    {pending ? "در حال حذف…" : "بله، حذف کن"}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                    انصراف
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setConfirmDelete(true)}
                  className="text-destructive hover:text-destructive"
                >
                  حذف خدمت
                </Button>
              ))}
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : editing ? "ذخیره" : "ثبت"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * فرم لاین. ساخت از ۲۰۲۶-۰۸-۱۸ ممکن شد؛ پیش از آن لاین‌ها فقط با `seed`
 * می‌آمدند و کلینیک نمی‌توانست بخش تازه‌ای باز کند.
 *
 * `editing = null` یعنی «لاین جدید». حرفِ کد فقط در همان حالت گرفته می‌شود:
 * بعد از ساخت قفل است چون پیشوند کد پروندهٔ بیماران آن لاین می‌شود و روی
 * کدهای صادرشده نشسته.
 */
function LineDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Line | null
  onClose: () => void
  onSaved: () => void
}) {
  // مقداردهی از `editing` با `key` در محل استفاده — نه `setState` داخل `effect`
  const [code, setCode] = React.useState("")
  const [name, setName] = React.useState(editing?.name ?? "")
  const [ownsClients, setOwnsClients] = React.useState(editing?.ownsClients ?? false)
  const [recallsEnabled, setRecallsEnabled] = React.useState(editing?.recallsEnabled ?? true)
  const [pending, setPending] = React.useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing && !/^[A-Za-z]$/.test(code.trim())) {
      toast.error("کد لاین باید یک حرف لاتین باشد، مثل `L`")
      return
    }
    setPending(true)
    try {
      if (editing) {
        await apiFetch(`/api/v1/lines/${editing.id}`, {
          method: "PATCH",
          body: { name, ownsClients, recallsEnabled },
        })
        toast.success("لاین ویرایش شد")
      } else {
        await apiFetch("/api/v1/lines", {
          method: "POST",
          body: { code: code.trim().toUpperCase(), name, ownsClients, recallsEnabled },
        })
        toast.success("لاین ساخته شد")
      }
      onClose()
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  /** لاین حذف نمی‌شود (خدمت و بیمار و تسویه به آن وصل‌اند)، بایگانی می‌شود */
  async function toggleArchive() {
    if (!editing) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/lines/${editing.id}`, {
        method: "PATCH",
        body: { active: !editing.active },
      })
      toast.success(
        editing.active
          ? "لاین بایگانی شد — خدمت‌هایش هم از فرم‌ها بیرون رفتند"
          : "لاین برگشت",
      )
      onClose()
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش لاین" : "لاین جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="ln-code">حرف کد</Label>
            <Input
              id="ln-code"
              dir="ltr"
              className="text-right"
              maxLength={1}
              value={editing ? editing.code : code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              disabled={Boolean(editing)}
              required
            />
            <p className="text-[11px] text-muted-foreground">
              {editing
                ? "حرف کد عوض نمی‌شود — در کد پرونده‌های صادرشده نشسته است."
                : "یک حرف لاتین، پیشوند کد پروندهٔ بیماران این لاین. بعد از ساخت قفل می‌شود."}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ln-name">نام لاین</Label>
            <Input id="ln-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2.5 text-[12.5px] text-secondary-foreground">
              <input
                type="checkbox"
                checked={ownsClients}
                onChange={(e) => setOwnsClients(e.target.checked)}
                className="size-4 flex-none accent-primary"
              />
              مالکیت مستقل مشتری
            </label>
            <p className="text-[11px] text-muted-foreground">
              مشتری این لاین وقتی خدمت همین لاین را می‌گیرد، صددرصد درآمد پای ارائه‌دهنده
              می‌نشیند. تغییرش روی محاسبهٔ تسویه‌های بعدی — و گزارش دوره‌های گذشته که
              دوباره حساب می‌شوند — اثر دارد.
            </p>
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2.5 text-[12.5px] text-secondary-foreground">
              <input
                type="checkbox"
                checked={recallsEnabled}
                onChange={(e) => setRecallsEnabled(e.target.checked)}
                className="size-4 flex-none accent-primary"
              />
              پیگیری خودکار
            </label>
            <p className="text-[11px] text-muted-foreground">
              خاموش باشد، مراجعان این لاین در فهرست پیگیری (ترمیم، تزریق دوم، نوبت ازدست‌رفته)
              نمی‌آیند.
            </p>
          </div>
          <DialogFooter className="sm:justify-between">
            {editing ? (
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={toggleArchive}>
                {editing.active ? "بایگانی لاین" : "برگرداندن از بایگانی"}
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : editing ? "ذخیره" : "ساخت لاین"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** فرم ارائه‌دهنده، دو حالته: ثبت تازه و ویرایش (حرف کد فقط از همین‌جا داده می‌شود). */
function ProviderDialog({
  open,
  onOpenChange,
  editing,
  lines,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** خالی یعنی «ارائه‌دهنده جدید» */
  editing: Provider | null
  lines: Line[]
  onSaved: () => void
}) {
  // مقداردهی از `editing` با `key` در محل استفاده — نه `setState` داخل `effect`
  const [name, setName] = React.useState(editing?.name ?? "")
  const [type, setType] = React.useState(editing?.type ?? "")
  const [lineId, setLineId] = React.useState(editing?.lineId ?? "")
  const [code, setCode] = React.useState(editing?.code ?? "")
  const [pending, setPending] = React.useState(false)

  function reset() {
    setName("")
    setType("")
    setLineId("")
    setCode("")
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    try {
      if (editing) {
        // `null` نه `undefined`: پاک‌کردن حرف کد باید واقعاً پاکش کند
        await apiFetch(`/api/v1/providers/${editing.id}`, {
          method: "PATCH",
          body: { name, type, lineId: lineId || null, code: code || null },
        })
        toast.success("ارائه‌دهنده ویرایش شد")
      } else {
        await apiFetch("/api/v1/providers", {
          method: "POST",
          body: { name, type, lineId: lineId || undefined, code: code || undefined },
        })
        toast.success("ارائه‌دهنده ثبت شد")
        reset()
      }
      onOpenChange(false)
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
        <Button variant="outline" size="sm" className="h-[34px] rounded-[10px] text-[12.5px]">
          ارائه‌دهنده جدید
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش ارائه‌دهنده" : "ارائه‌دهنده جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="pr-name">نام</Label>
            <Input id="pr-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-type">نوع (مثلاً پزشک، تکنسین)</Label>
            <Input id="pr-type" value={type} onChange={(e) => setType(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-line">لاین (اختیاری)</Label>
            <Select value={lineId} onValueChange={setLineId}>
              <SelectTrigger id="pr-line" className="w-full">
                <SelectValue placeholder="بدون لاین" />
              </SelectTrigger>
              <SelectContent>
                {/* لاینِ بایگانی انتخاب‌شدنی نیست، ولی اگر ارائه‌دهنده از قبل
                    رویش نشسته باید در فهرست بماند تا ویرایشِ نام او آن را نپراند */}
                {lines
                  .filter((l) => l.active || l.id === editing?.lineId)
                  .map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-code">حرف کد مشتری (اختیاری)</Label>
            <Input
              id="pr-code"
              dir="ltr"
              maxLength={1}
              placeholder="M"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              یک حرف لاتین — حرف دوم کد پرونده مشتری‌های خودش می‌شود. خالی یعنی
              مشتری‌هایش در استخر خود کلینیک می‌نشینند.
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : editing ? "ذخیره" : "ثبت"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
