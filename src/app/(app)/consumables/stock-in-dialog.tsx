"use client"

// «ثبت ورود کالا» (سربرگ طرح `5a`) — ورودِ انبار، نه ویرایش قلم.
// عمداً از `stockDelta` استفاده می‌کند نه `stock` مطلق: دو انباردار همزمان
// نباید ورودِ هم را پاک کنند. تبدیل «بسته» به «واحد مصرف» این‌جا انجام می‌شود.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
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
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { MATERIALS_CATEGORY } from "@/lib/stock-lot-display"
import type { Item } from "./item-dialog"

/** بچ/انقضا فقط برای «مواد» — نه مصرفی و نه وسایل (تصمیم مالک ۲۰۲۶-۱۱-۱۴) */
function allowsLotExpiry(item: Item | null): boolean {
  return item?.category === MATERIALS_CATEGORY
}

export function StockInDialog({ items, onSaved }: { items: Item[]; onSaved: () => void }) {
  const [open, setOpen] = React.useState(false)
  const [itemId, setItemId] = React.useState("")
  const [qty, setQty] = React.useState("")
  /** واحدی که انباردار می‌شمارد: بسته یا واحد مصرف */
  const [inPacks, setInPacks] = React.useState(true)
  // تأمین‌کننده و قیمت خرید (v1.33) — اختیاری، به دفتر `stock_movements` می‌روند
  const [supplier, setSupplier] = React.useState("")
  const [price, setPrice] = React.useState("")
  const [lotCode, setLotCode] = React.useState("")
  const [expiresAt, setExpiresAt] = React.useState<Date | null>(null)
  const [pending, setPending] = React.useState(false)

  const item = items.find((i) => i.id === itemId) ?? null
  const showLotExpiry = allowsLotExpiry(item)
  const ratio = item?.packRatio ?? 1
  const hasPack = Boolean(item?.purchaseUnit && item.packRatio && item.packRatio > 1)
  const usePacks = hasPack && inPacks
  const amount = Number(qty)
  // ستون `numeric(…,3)` است، پس اول گرد و بعد نگهبان: با ترتیب برعکس، ورودی
  // زیر یک‌هزارم از نگهبان رد می‌شد و بعد صفر می‌رفت سرور — یک `UPDATE` بی‌اثر
  // با پیام موفقیت
  const raw = Number.isFinite(amount) && amount > 0 ? (usePacks ? amount * ratio : amount) : 0
  const delta = Math.round(raw * 1000) / 1000

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) {
      setItemId("")
      setQty("")
      setInPacks(true)
      setSupplier("")
      setPrice("")
      setLotCode("")
      setExpiresAt(null)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!item) return toast.error("قلم را انتخاب کنید")
    if (delta <= 0) return toast.error("مقدار ورود باید بزرگ‌تر از صفر باشد")
    setPending(true)
    try {
      // `Number("")` صفر است و «قیمت ثبت نشد» را «مجانی» می‌کرد — کلیدِ خالی اصلاً نمی‌رود
      const withLot = showLotExpiry
      await apiFetch(`/api/v1/consumables/${item.id}`, {
        method: "PATCH",
        body: {
          stockDelta: delta,
          ...(supplier.trim() === "" ? {} : { supplier: supplier.trim() }),
          ...(price === "" ? {} : { unitPurchasePrice: Number(price) }),
          ...(withLot && lotCode.trim() !== "" ? { lotCode: lotCode.trim() } : {}),
          ...(withLot && expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
        },
      })
      toast.success("ورود کالا ثبت شد")
      handleOpenChange(false)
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
          ثبت ورود کالا
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ثبت ورود کالا</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="stockin-item">قلم</Label>
            <Select
              value={itemId}
              onValueChange={(v) => {
                setItemId(v)
                setInPacks(true)
                // تعویض قلم: اگر دیگر «مواد» نبود، بچ/انقضا نباید بماند
                const next = items.find((i) => i.id === v) ?? null
                if (!allowsLotExpiry(next)) {
                  setLotCode("")
                  setExpiresAt(null)
                }
              }}
            >
              <SelectTrigger id="stockin-item" className="w-full">
                <SelectValue placeholder="انتخاب کنید" />
              </SelectTrigger>
              <SelectContent>
                {items.map((i) => (
                  <SelectItem key={i.id} value={i.id}>
                    {i.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="stockin-qty">مقدار</Label>
            <Input
              id="stockin-qty"
              inputMode="decimal"
              dir="ltr"
              className="text-right"
              value={qty}
              onChange={(e) => setQty(toLatinDigits(e.target.value))}
              required
            />
          </div>

          {hasPack && item && (
            <div className="flex gap-1 rounded-xl bg-surface-sunken p-1">
              {[true, false].map((packs) => (
                <button
                  key={String(packs)}
                  type="button"
                  aria-pressed={inPacks === packs}
                  onClick={() => setInPacks(packs)}
                  className={`flex-1 rounded-[9px] px-3 py-2 text-[12.5px] transition-colors ${
                    inPacks === packs
                      ? "border border-input bg-card font-medium"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {packs ? item.purchaseUnit : item.unit}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="stockin-supplier">تأمین‌کننده (اختیاری)</Label>
            <Input
              id="stockin-supplier"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
            />
          </div>

          {showLotExpiry && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="stockin-lot">کد بچ / لات (اختیاری)</Label>
                <Input id="stockin-lot" value={lotCode} onChange={(e) => setLotCode(e.target.value)} />
              </div>

              <div className="space-y-1.5">
                <Label>تاریخ انقضا (اختیاری)</Label>
                <JalaliDatePicker value={expiresAt} onChange={setExpiresAt} />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="stockin-price">
              قیمت خرید هر {item?.unit ?? "واحد"} — ریال (اختیاری)
            </Label>
            <Input
              id="stockin-price"
              inputMode="numeric"
              dir="ltr"
              className="text-right"
              value={price}
              onChange={(e) => setPrice(toLatinDigits(e.target.value).replace(/[^0-9]/g, ""))}
            />
            <p className="text-[11px] text-muted-foreground">
              اگر وارد شود، بهای واحدِ این قلم هم به همین قیمت به‌روز می‌شود.
            </p>
          </div>

          {item && delta > 0 && (
            <p className="text-xs text-muted-foreground">
              {toPersianDigits(String(delta))} {item.unit} به موجودی اضافه می‌شود؛ موجودی فعلی{" "}
              {toPersianDigits(String(item.stock))} {item.unit} است.
            </p>
          )}

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : "ثبت ورود"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
