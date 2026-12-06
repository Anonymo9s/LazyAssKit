"use client"

// صفحهٔ انبار = خودِ کارت `5a`.
//
// از روی کارت پورت شده، نه از جدول قبلی: سربرگ تمام‌عرض، کلید سه‌خانهٔ دسته،
// و زیرش جدول ۶۳۰ پیکسلی کنار ریلِ ۳۳۰ پیکسلی. موجودی همیشه به **واحد مصرف**
// نشان داده و کم می‌شود؛ بسته دست‌نخورده می‌ماند.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch, ApiError } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { useCan } from "@/components/session-context"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toPersianDigits } from "@/lib/digits"
import { lowStockCount, stockLevel, type StockLevel } from "@/lib/stock"
import {
  MATERIALS_CATEGORY,
  expiryLevel,
  formatLotExpiry,
  nearOrExpiredCount,
  type ExpiryLevel,
} from "@/lib/stock-lot-display"
import { packBreakdown } from "@/lib/visit"
import { CATEGORIES, EQUIPMENT, ItemDialog, type Item } from "./item-dialog"
import { MovementsDialog } from "./movements-dialog"
import { StockInDialog } from "./stock-in-dialog"

const USAGE_LOCKED = "usage_locked"

const SORTS = {
  name: { label: "نام", cmp: (a: Item, b: Item) => a.name.localeCompare(b.name, "fa") },
  stock: { label: "موجودی", cmp: (a: Item, b: Item) => b.stock - a.stock },
  low: {
    label: "کسری اول",
    cmp: (a: Item, b: Item) => {
      const al = stockLevel(a) !== "ok" ? 0 : 1
      const bl = stockLevel(b) !== "ok" ? 0 : 1
      return al - bl || a.name.localeCompare(b.name, "fa")
    },
  },
  unitCost: { label: "بهای واحد", cmp: (a: Item, b: Item) => (b.unitCost ?? 0) - (a.unitCost ?? 0) },
  category: {
    label: "دسته",
    cmp: (a: Item, b: Item) => (a.category ?? "").localeCompare(b.category ?? "", "fa"),
  },
} as const
type SortKey = keyof typeof SORTS

/**
 * نشان وضعیت — آستانه از `stockLevel` می‌آید تا با عددِ نشانِ منو یکی باشد:
 * `min_stock`ِ قلم اگر ثبت شده، وگرنه همان حدسِ «کمتر از یک بسته».
 */
const TONES: Record<StockLevel, { label: string; cls: string }> = {
  out: { label: "تمام شد", cls: "bg-status-noshow/13 text-status-noshow-fg" },
  low: { label: "کسری", cls: "bg-status-booked-bg text-status-booked-fg" },
  ok: { label: "کافی", cls: "bg-status-done/13 text-status-done-fg" },
}

/** هشدار انقضا — فقط نمایش؛ ورود/مصرف را مسدود نمی‌کند (LAZ-37) */
const EXPIRY_TONES: Record<Exclude<ExpiryLevel, "ok">, { label: string; cls: string }> = {
  expired: { label: "منقضی", cls: "bg-status-noshow/13 text-status-noshow-fg" },
  near: { label: "نزدیک انقضا", cls: "bg-status-booked-bg text-status-booked-fg" },
}

/** «۷ جعبه» زیر عدد موجودی — نمایش است، ذخیره همیشه به واحد مصرف */
function packLabel(item: Item) {
  const split = packBreakdown(item.stock, item.packRatio)
  // بدون بستهٔ کامل، «۰ تیوب و ۹۰ گرم» فقط تکرارِ همان عدد بالاست
  if (!split || !split.packs || !item.purchaseUnit) return null
  const rest = split.rest ? ` و ${toPersianDigits(String(split.rest))} ${item.unit}` : ""
  return `${toPersianDigits(String(split.packs))} ${item.purchaseUnit}${rest}`
}

export function ConsumablesView() {
  // همان فهرست نقشِ `POST /api/v1/consumables`. دکمهٔ ساخت/ویرایش برای فروش و
  // لاین دیده می‌شد و روی ذخیره `403` می‌داد
  const canManage = useCan("management", "secretary")
  // حذف/بایگانی فقط مدیریت — همان فهرست نقشِ `DELETE /api/v1/consumables/:id`
  const isManager = useCan("management")
  const [items, setItems] = React.useState<Item[] | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Item | null>(null)
  const [category, setCategory] = React.useState<string>(CATEGORIES[0])
  const [search, setSearch] = React.useState("")
  const [sortKey, setSortKey] = React.useState<SortKey>("name")
  /** قلمی که تاریخچه‌اش باز است (v1.33) — دیالوگ `stock_movements` */
  const [historyItem, setHistoryItem] = React.useState<Item | null>(null)

  const reload = React.useCallback(() => {
    apiFetch<Item[]>("/api/v1/consumables")
      .then((rows) => {
        setItems(rows)
        setLoadError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setLoadError(e.message)
        setItems(null)
      })
  }, [])

  React.useEffect(() => {
    apiFetch<Item[]>("/api/v1/consumables")
      .then((rows) => {
        setItems(rows)
        setLoadError(null)
      })
      .catch((e: Error) => {
        toast.error(e.message)
        setLoadError(e.message)
        setItems(null)
      })
  }, [])

  const categoryOf = (i: Item) => i.category ?? CATEGORIES[0]
  // قلم بدون دسته (ثبت‌های قبل از این تغییر) زیر «مواد» می‌نشیند تا گم نشود
  const q = search.trim()
  const catalog = items ?? []
  const rows = catalog
    .filter((i) => categoryOf(i) === category && (!q || i.name.includes(q)))
    .sort(SORTS[sortKey].cmp)
  const equipment = category === EQUIPMENT
  // «وسایل» موجودی ندارد، پس حرکتی هم ندارد؛ API هم فقط مدیریت/منشی
  const showHistory = !equipment && canManage
  const stockable = catalog.filter((i) => categoryOf(i) !== EQUIPMENT)

  function edit(item: Item) {
    // ردیف برای نقشی که ویرایش ندارد فقط نمایش است — دیالوگی که ذخیره‌اش
    // `403` می‌شود باز نمی‌شود
    if (!canManage) return
    setEditing(item)
    setDialogOpen(true)
  }

  /**
   * حذف؛ اگر سرور به‌خاطر مصرفِ ثبت‌شده `409` بدهد (کدِ ثابت `USAGE_LOCKED`)،
   * پیشنهاد بایگانی می‌دهیم. ارجاعِ نسخهٔ خدمت کدِ دیگری دارد (یا اصلاً ندارد) —
   * همان‌جا فقط خطا نشان داده می‌شود، بدون پیشنهاد بایگانی.
   */
  async function removeItem(item: Item) {
    if (!window.confirm(`حذف قلم «${item.name}»؟`)) return
    try {
      await apiFetch(`/api/v1/consumables/${item.id}`, { method: "DELETE" })
      toast.success("قلم حذف شد")
      reload()
    } catch (err) {
      const message = (err as Error).message
      if (!(err instanceof ApiError) || err.code !== USAGE_LOCKED) {
        toast.error(message)
        return
      }
      if (
        !window.confirm(
          "این قلم سابقهٔ مصرف دارد و حذف نمی‌شود. بایگانی شود؟ (از فهرست‌ها پنهان می‌شود؛ تاریخچه می‌ماند)",
        )
      )
        return
      try {
        await apiFetch(`/api/v1/consumables/${item.id}`, { method: "PATCH", body: { archived: true } })
        toast.success("قلم بایگانی شد")
        reload()
      } catch (archiveErr) {
        toast.error((archiveErr as Error).message)
      }
    }
  }

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b bg-card px-[26px] py-[22px]">
        <div>
          <div className="text-[12.5px] text-muted-foreground">
            {items === null
              ? loadError
                ? "بارگذاری نشد"
                : "در حال بارگذاری…"
              : `${toPersianDigits(String(items.length))} قلم فعال`}
          </div>
          <h1 className="mt-[3px] text-[24px] font-medium">انبار</h1>
        </div>
        {canManage && (
          <div className="flex items-center gap-[10px]">
            <MovementsDialog item={historyItem} onOpenChange={(o) => !o && setHistoryItem(null)} />
            <StockInDialog items={stockable} onSaved={reload} />
            <ItemDialog
              key={editing?.id ?? "new"}
              open={dialogOpen}
              onOpenChange={(o) => {
                setDialogOpen(o)
                if (!o) setEditing(null)
              }}
              editing={editing}
              onSaved={reload}
            />
          </div>
        )}
      </header>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        {/* کلید دسته: زمینهٔ فرورفته، خانهٔ فعال ته‌رنگ رنگ اصلی */}
        <div className="flex w-fit gap-[6px] rounded-[12px] bg-muted p-[4px]">
          {CATEGORIES.map((c) => {
            // نشانِ منو کلِ انبار را می‌شمارد ولی این صفحه یک دسته را نشان
            // می‌دهد؛ بدون شمارِ هر خانه، کاربر روی نشان کلیک می‌کرد و به تبی
            // می‌رسید که کسری‌اش جای دیگری بود
            const inCat = catalog.filter((i) => categoryOf(i) === c)
            const short = lowStockCount(inCat)
            // هشدار انقضا فقط «مواد» — بچ/انقضا برای مصرفی و وسایل نیست
            const expiring = c === MATERIALS_CATEGORY ? nearOrExpiredCount(inCat) : 0
            return (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`flex items-center gap-[7px] rounded-[9px] px-[18px] py-[8px] text-[12.5px] transition-colors max-md:min-h-[44px] ${
                category === c
                  ? "bg-primary/20 font-medium text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {c}
              {short > 0 && (
                <span
                  className="rounded-full bg-status-noshow/12 px-[6px] text-[10.5px] font-medium text-status-noshow-fg tabular-nums"
                  title="کسری موجودی"
                >
                  {toPersianDigits(String(short))}
                </span>
              )}
              {expiring > 0 && (
                <span
                  className="rounded-full bg-status-booked-bg px-[6px] text-[10.5px] font-medium text-status-booked-fg tabular-nums"
                  title="نزدیک انقضا یا منقضی"
                >
                  {toPersianDigits(String(expiring))}
                </span>
              )}
            </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1 space-y-1.5">
            <Label htmlFor="consumables-search" className="sr-only">
              جست‌وجوی نام قلم
            </Label>
            <Input
              id="consumables-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جست‌وجوی نام قلم…"
              className="h-[38px]"
            />
          </div>
          <div className="w-[170px] space-y-1.5">
            <Label htmlFor="consumables-sort" className="sr-only">
              مرتب‌سازی
            </Label>
            <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
              <SelectTrigger id="consumables-sort" className="h-[38px] w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORTS) as SortKey[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {SORTS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row">
          <section className="min-w-0 flex-1 overflow-hidden rounded-2xl border bg-card">
            {/* سرستون فقط دسکتاپ — در ۳۴۸ پیکسل مجموع ستون‌های ثابت ۱۴۷ پیکسل
                از عرض بیشتر می‌شد و چون `overflow` مخفی بود، آن ۱۴۷ پیکسل روی
                موبایل اصلاً وجود نداشت. ردیف در موبایل کارت دو‌سطری است. */}
            <div className="flex gap-[12px] border-b px-[18px] py-[13px] text-[11px] text-muted-foreground max-md:hidden">
              <div className="min-w-0 flex-1">نام قلم</div>
              {equipment ? (
                <div className="w-[112px] flex-none">محل</div>
              ) : (
                <>
                  <div className="w-[112px] flex-none">واحد خرید</div>
                  <div className="w-[86px] flex-none">واحد مصرف</div>
                  <div className="w-[86px] flex-none">موجودی</div>
                </>
              )}
              <div className="w-[69px] flex-none">وضعیت</div>
              {/* هم‌عرضِ دکمه‌های تاریخچه/حذف تا ستون‌های سطرها زیر سربرگ بمانند */}
              {(showHistory || isManager) && (
                <div className={`flex-none ${showHistory && isManager ? "w-[136px]" : "w-[64px]"}`} />
              )}
            </div>

            {items === null && !loadError ? (
              <p className="px-[18px] py-12 text-center text-[12px] text-muted-foreground">
                در حال بارگذاری…
              </p>
            ) : loadError && items === null ? (
              <div role="alert" className="flex flex-col items-center gap-3 px-[18px] py-12 text-center">
                <p className="text-[13.5px] font-medium">انبار بارگذاری نشد</p>
                <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLoadError(null)
                    setItems(null)
                    reload()
                  }}
                  className="h-[38px] rounded-[10px] border border-primary px-4 text-[12.5px] font-medium text-accent-foreground transition-colors hover:bg-accent"
                >
                  تلاش دوباره
                </button>
              </div>
            ) : rows.length === 0 ? (
              <p className="px-[18px] py-12 text-center text-[12px] text-muted-foreground">
                {q ? "قلمی با این نام یافت نشد" : "در این دسته قلمی ثبت نشده است"}
              </p>
            ) : (
              rows.map((it) => {
                const tone = TONES[stockLevel(it)]
                const pack = packLabel(it)
                const materials = categoryOf(it) === MATERIALS_CATEGORY
                const expLevel = materials ? expiryLevel(it.nearestExpiresAt) : null
                const expTone = expLevel && expLevel !== "ok" ? EXPIRY_TONES[expLevel] : null
                const expiryLabel =
                  materials && it.nearestExpiresAt ? formatLotExpiry(it.nearestExpiresAt) : ""
                return (
                  // سطر دیگر خودش `button` نیست: دکمهٔ «تاریخچه»/«حذف» داخل دکمهٔ
                  // ویرایش HTML نامعتبر می‌شد، پس سطر یک `div` با چند دکمه است
                  <div
                    key={it.id}
                    className="flex w-full items-center border-b transition-colors last:border-b-0 hover:bg-surface-hover max-md:flex-col max-md:items-stretch"
                  >
                  <button
                    type="button"
                    onClick={() => edit(it)}
                    className="flex min-w-0 flex-1 gap-[12px] px-[18px] py-[14px] text-start max-md:flex-wrap max-md:gap-x-[14px] max-md:gap-y-[8px] max-md:pb-[10px]"
                  >
                    <div className="min-w-0 flex-1 max-md:basis-full">
                      <div className="truncate text-[13px] font-medium max-md:whitespace-normal">
                        {it.name}
                      </div>
                      <div className="mt-[4px] truncate text-[10.5px] text-muted-foreground">
                        {/* «وسایل» قیمت واحد ندارد؛ «۰ ریال» بدتر از نبودنش است */}
                        {categoryOf(it)}
                        {!!it.unitCost && it.unitCost > 0 && ` · ${formatRial(it.unitCost)}`}
                      </div>
                      {expiryLabel && (
                        <div
                          className={`mt-[4px] text-[10.5px] ${
                            expLevel === "expired"
                              ? "text-status-noshow-fg"
                              : expLevel === "near"
                                ? "text-status-booked-fg"
                                : "text-muted-foreground"
                          }`}
                        >
                          انقضا {expiryLabel}
                        </div>
                      )}
                    </div>

                    {equipment ? (
                      <div className="w-[112px] flex-none text-[12px] text-secondary-foreground max-md:w-auto">
                        {it.location ?? "بدون محل"}
                      </div>
                    ) : (
                      <>
                        <div className="w-[112px] flex-none max-md:w-auto">
                          <div className="text-[12px] text-secondary-foreground">
                            {it.purchaseUnit ?? "—"}
                          </div>
                          {it.purchaseUnit && (
                            <div className="mt-[4px] text-[10.5px] text-accent-foreground">
                              ۱ {it.purchaseUnit} = {toPersianDigits(String(it.packRatio ?? 1))}{" "}
                              {it.unit}
                            </div>
                          )}
                        </div>
                        {/* تنها ستونی که در موبایل پنهان می‌شود، و تکراری است:
                            واحد مصرف همان‌جا کنار عدد موجودی («۱۵ ویال») هم
                            می‌آید. اطلاعاتی از دست نمی‌رود. */}
                        <div className="w-[86px] flex-none text-[12px] text-secondary-foreground max-md:hidden">
                          {it.unit}
                        </div>
                        <div className="w-[86px] flex-none max-md:w-auto">
                          <div className="text-[14px] font-semibold">
                            {toPersianDigits(String(it.stock))} {it.unit}
                          </div>
                          {pack && (
                            <div className="mt-[3px] text-[10.5px] text-muted-foreground">{pack}</div>
                          )}
                          {/* بدون نشان‌دادن آستانه، «کسری» یک برچسبِ بی‌دلیل است */}
                          {it.minStock !== null && it.minStock !== undefined && (
                            <div className="mt-[3px] text-[10.5px] text-muted-foreground">
                              حداقل {toPersianDigits(String(it.minStock))}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    <div className="flex w-[69px] flex-none flex-col items-start gap-[4px] max-md:w-auto max-md:flex-row max-md:flex-wrap">
                      {equipment ? (
                        <span className="inline-block rounded-full bg-primary/15 px-[10px] py-[4px] text-[11px] font-medium text-accent-foreground">
                          وسیله
                        </span>
                      ) : (
                        <span
                          className={`inline-block rounded-full px-[10px] py-[4px] text-[11px] font-medium ${tone.cls}`}
                        >
                          {tone.label}
                        </span>
                      )}
                      {expTone && (
                        <span
                          className={`inline-block rounded-full px-[10px] py-[4px] text-[11px] font-medium ${expTone.cls}`}
                        >
                          {expTone.label}
                        </span>
                      )}
                    </div>
                  </button>
                  {(showHistory || isManager) && (
                    <div className="me-[14px] flex flex-none gap-[6px] max-md:mx-[18px] max-md:mb-[14px] max-md:flex-col">
                      {showHistory && (
                        <button
                          type="button"
                          onClick={() => setHistoryItem(it)}
                          className="w-[64px] flex-none rounded-[9px] border py-[6px] text-[11px] text-muted-foreground transition-colors hover:text-foreground max-md:min-h-[44px] max-md:w-auto max-md:text-[12.5px]"
                        >
                          تاریخچه
                        </button>
                      )}
                      {/* حذف فقط مدیریت — همان فهرست نقشِ `DELETE /api/v1/consumables/:id` */}
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => removeItem(it)}
                          className="w-[64px] flex-none rounded-[9px] border border-status-noshow/40 py-[6px] text-[11px] text-status-noshow-fg transition-colors hover:bg-status-noshow/10 max-md:min-h-[44px] max-md:w-auto max-md:text-[12.5px]"
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  )}
                  </div>
                )
              })
            )}
          </section>

          {/* ریل «وسایل» حذف شد (v1.84): وسایل تبِ خودش را دارد و کنارِ مواد فقط شلوغی بود */}
        </div>
      </div>
    </div>
  )
}
