"use client"

// کاتالوگ دوره‌ها. از `v1.16` یک دوره **چند خدمت** دارد، هرکدام با تعداد جلسهٔ
// خودش («دورهٔ پوست» = چند جلسه فیشال بعلاوهٔ چند جلسه پزشک). قیمت روی خودِ دوره
// است و مبلغ هر جلسه از تقسیم قیمت بر جمع جلسه‌های همهٔ قلم‌ها می‌آید.
import * as React from "react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { formatRial } from "@/components/money"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { totalSessions } from "@/lib/package"
import { useCan } from "@/components/session-context"
import { ServicePickerField } from "@/components/service-picker-field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Trash2 } from "lucide-react"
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
import type { CategoryNode } from "@/lib/service-categories"

type Service = {
  id: string
  name: string
  lineId: string
  active: boolean
  lineActive: boolean
  category?: string | null
  categoryId?: string | null
  usageCount?: number
}
type PkgItem = { serviceId: string; serviceName: string; lineCode: string; sessions: number }
type Pkg = { id: string; name: string; price: number; providerId: string | null; items: PkgItem[]; sessionsTotal: number }
type Provider = { id: string; name: string }
const CLINIC = "clinic"
/** یک ردیف فرم — `serviceId` خالی یعنی هنوز انتخاب نشده */
type DraftItem = { serviceId: string; sessions: string }

export function PackagesView() {
  // همان فهرست نقشِ `POST/PATCH/DELETE /api/v1/packages` — برای لاین دیده
  // می‌شد و روی ذخیره `403` می‌داد
  const canManage = useCan("management")
  const [packages, setPackages] = React.useState<Pkg[] | null>(null)
  const [services, setServices] = React.useState<Service[]>([])
  const [categories, setCategories] = React.useState<CategoryNode[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Pkg | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const reload = React.useCallback(() => {
    apiFetch<Pkg[]>("/api/v1/packages")
      .then((rows) => {
        setPackages(rows)
        setLoadError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setLoadError(e.message)
        setPackages(null)
      })
  }, [])

  React.useEffect(() => {
    // `all=1`: ردیف‌های دورهٔ **موجود** نامشان را از همین فهرست می‌گیرند و بدون
    // بایگانی‌شده‌ها، ویرایشِ دوره یک خانهٔ خالی نشان می‌داد که کاربر با خدمتِ
    // دیگری پرش می‌کرد — یعنی جابه‌جاییِ بی‌صدای قلمِ دوره
    apiFetch<Pkg[]>("/api/v1/packages")
      .then((rows) => {
        setPackages(rows)
        setLoadError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setLoadError(e.message)
        setPackages(null)
      })
    apiFetch<Service[]>("/api/v1/services?all=1&stats=1")
      .then(setServices)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<CategoryNode[]>("/api/v1/service-categories")
      .then(setCategories)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  const remove = (pkg: Pkg) => {
    // حذف یک‌کلیکی بود (فاز ۴) — همان الگوی تأییدِ حذفِ قرارداد و تعدیل
    if (!window.confirm(`دورهٔ «${pkg.name}» حذف شود؟`)) return
    setBusy(pkg.id)
    apiFetch(`/api/v1/packages/${pkg.id}`, { method: "DELETE" })
      .then(() => {
        toast.success("دوره حذف شد")
        reload()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(null))
  }

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="بستهٔ چندجلسه‌ای از یک یا چند خدمت" title="دوره‌ها">
        {canManage && (
        <PackageDialog
          key={editing?.id ?? "new"}
          open={dialogOpen}
          onOpenChange={(o) => {
            setDialogOpen(o)
            if (!o) setEditing(null)
          }}
          editing={editing}
          services={services}
          categories={categories}
          providers={providers}
          onSaved={reload}
        />
        )}
      </PageHeader>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        <p className="text-[12px] text-muted-foreground">
          پول هنگام فروش گرفته می‌شود، ولی درآمد جلسه‌به‌جلسه و در همان ماهی که جلسه انجام شده
          حساب می‌شود. فروش دوره به یک نفر از <b>پروندهٔ بیمار</b> انجام می‌شود.
        </p>

        {packages === null && !loadError ? (
          <p className="py-10 text-center text-sm text-muted-foreground">در حال بارگذاری…</p>
        ) : loadError && packages === null ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-[13.5px] font-medium">دوره‌ها بارگذاری نشد</p>
            <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoadError(null)
                setPackages(null)
                reload()
              }}
            >
              تلاش دوباره
            </Button>
          </div>
        ) : packages !== null && packages.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">دوره‌ای تعریف نشده است</p>
        ) : (
          <div className="grid gap-[14px] sm:grid-cols-2 xl:grid-cols-3">
            {(packages ?? []).map((pkg) => (
              <article key={pkg.id} className="flex flex-col rounded-[16px] border bg-card p-[18px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium">{pkg.name}</div>
                    <div className="mt-[3px] text-[11px] text-muted-foreground">
                      {toPersianDigits(String(pkg.sessionsTotal))} جلسه ·{" "}
                      {toPersianDigits(String(pkg.items.length))} خدمت
                    </div>
                  </div>
                  <div className="text-left">
                    <div className="text-[14px] font-medium tabular-nums">
                      {formatRial(pkg.price)}
                    </div>
                    <div className="mt-[3px] text-[10.5px] text-muted-foreground">
                      {providers.find((p) => p.id === pkg.providerId)?.name ?? "سهم کلینیک"}
                    </div>
                  </div>
                </div>

                <ul className="mt-[14px] flex flex-1 flex-col gap-[6px]">
                  {pkg.items.map((i) => (
                    <li
                      key={i.serviceId}
                      className="flex items-center justify-between gap-2 rounded-[10px] bg-muted px-[11px] py-[8px]"
                    >
                      <span className="min-w-0 truncate text-[12px]">
                        {i.serviceName}
                        <span className="text-muted-foreground"> ({i.lineCode})</span>
                      </span>
                      <span className="flex-none text-[11.5px] text-secondary-foreground tabular-nums">
                        {toPersianDigits(String(i.sessions))} جلسه
                      </span>
                    </li>
                  ))}
                </ul>

                {canManage && (
                  <div className="mt-[14px] flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setEditing(pkg)
                        setDialogOpen(true)
                      }}
                    >
                      ویرایش
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy === pkg.id}
                      onClick={() => remove(pkg)}
                    >
                      حذف
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function PackageDialog({
  open,
  onOpenChange,
  editing,
  services,
  categories,
  providers,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Pkg | null
  services: Service[]
  categories: CategoryNode[]
  providers: Provider[]
  onSaved: () => void
}) {
  const [name, setName] = React.useState(editing?.name ?? "")
  const [price, setPrice] = React.useState(String(editing?.price ?? ""))
  const [providerId, setProviderId] = React.useState(editing?.providerId ?? CLINIC)
  const [items, setItems] = React.useState<DraftItem[]>(
    editing?.items.map((i) => ({ serviceId: i.serviceId, sessions: String(i.sessions) })) ?? [
      { serviceId: "", sessions: "1" },
    ],
  )
  const [pending, setPending] = React.useState(false)

  const clean = items
    .filter((i) => i.serviceId && Number(toLatinDigits(i.sessions)) > 0)
    .map((i) => ({ serviceId: i.serviceId, sessions: Number(toLatinDigits(i.sessions)) }))
  const sessions = totalSessions(clean)
  const rial = Number(toLatinDigits(price)) || 0

  const setItem = (index: number, patch: Partial<DraftItem>) =>
    setItems((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return toast.error("نام دوره را بنویسید")
    if (!clean.length) return toast.error("حداقل یک خدمت با تعداد جلسه لازم است")
    if (new Set(clean.map((i) => i.serviceId)).size !== clean.length)
      return toast.error("هر خدمت فقط یک‌بار در دوره می‌آید")
    setPending(true)
    const body = { name: name.trim(), price: rial, items: clean, providerId: providerId === CLINIC ? null : providerId }
    try {
      if (editing) {
        await apiFetch(`/api/v1/packages/${editing.id}`, { method: "PATCH", body })
        toast.success("دوره ویرایش شد")
      } else {
        await apiFetch("/api/v1/packages", { method: "POST", body })
        toast.success("دوره ثبت شد")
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
        <Button variant="accent">دورهٔ جدید</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش دوره" : "دورهٔ جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="pkg-name">نام دوره</Label>
            <Input
              id="pkg-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="دورهٔ پوست"
              required
            />
          </div>

          <div className="space-y-2">
            <Label>خدمت‌های دوره</Label>
            {items.map((row, index) => (
              <div key={index} className="flex items-center gap-2">
                <ServicePickerField
                  className="min-w-0 flex-1"
                  services={services.map((s) => {
                    const archived = !s.active || !s.lineActive
                    return {
                      ...s,
                      disabled: archived && row.serviceId !== s.id,
                      disabledLabel: archived ? "بایگانی" : undefined,
                    }
                  })}
                  categories={categories}
                  value={row.serviceId}
                  onValueChange={(v) => setItem(index, { serviceId: v })}
                  placeholder="خدمت"
                />
                <Input
                  type="number"
                  dir="ltr"
                  min={1}
                  value={row.sessions}
                  onChange={(e) => setItem(index, { sessions: e.target.value })}
                  aria-label="تعداد جلسه"
                  className="w-24 flex-none"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="حذف این خدمت"
                  disabled={items.length === 1}
                  onClick={() => setItems((rows) => rows.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-4" strokeWidth={1.5} />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setItems((rows) => [...rows, { serviceId: "", sessions: "1" }])}
            >
              + خدمت دیگر
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pkg-price">قیمت کل دوره (ریال)</Label>
            <Input
              id="pkg-price"
              type="number"
              dir="ltr"
              min={0}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pkg-provider">ارائه‌دهندهٔ مسئول</Label>
            <Select value={providerId} onValueChange={setProviderId}>
              <SelectTrigger id="pkg-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CLINIC}>بدون مسئول — تماماً سهم کلینیک</SelectItem>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11.5px] text-muted-foreground">
              پول دریافتی دوره در همان ماه با درصد قرارداد این شخص تسویه می‌شود؛ جلسه‌ها مبلغ جدا ندارند.
              {sessions > 0 ? ` ${toPersianDigits(String(sessions))} جلسه در کل.` : ""}
            </p>
          </div>

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {editing ? "ذخیره" : "ثبت دوره"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
