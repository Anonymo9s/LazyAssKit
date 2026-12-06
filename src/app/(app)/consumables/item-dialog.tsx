"use client"

// فرم قلم انبار (طرح `5a`) — واحد خرید و نسبت بسته با هم می‌آیند یا هیچ‌کدام.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { toPersianDigits } from "@/lib/digits"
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

export type Item = {
  id: string
  name: string
  unit: string
  /** فروش/لاین بها را نمی‌گیرند — پاسخ `GET /consumables` این کلید را ندارد */
  unitCost?: number
  purchaseUnit: string | null
  packRatio: number | null
  stock: number
  /** آستانهٔ کسری؛ خالی یعنی تعریف‌نشده و حدسِ «کمتر از یک بسته» کار می‌کند */
  minStock: number | null
  category: string | null
  location: string | null
  /** نزدیک‌ترین انقضای لاتِ باز — فقط «مواد»؛ از `GET /consumables` */
  nearestExpiresAt?: string | null
}

export const CATEGORIES = ["مواد", "مصرفی", "وسایل"] as const
/** «وسایل» موجودی ندارد، فقط تگ محل می‌گیرد (طرح `5a`؛ «اتاق» حذف شده) */
export const EQUIPMENT = "وسایل"

export function ItemDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Item | null
  onSaved: () => void
}) {
  // مقداردهی از editing با key در محل استفاده — نه setState داخل effect
  const [name, setName] = React.useState(editing?.name ?? "")
  const [unit, setUnit] = React.useState(editing?.unit ?? "")
  const [unitCost, setUnitCost] = React.useState(editing ? String(editing.unitCost ?? "") : "")
  const [category, setCategory] = React.useState<string>(editing?.category ?? "مواد")
  const [purchaseUnit, setPurchaseUnit] = React.useState(editing?.purchaseUnit ?? "")
  const [packRatio, setPackRatio] = React.useState(editing?.packRatio ? String(editing.packRatio) : "")
  const [stock, setStock] = React.useState(editing ? String(editing.stock) : "0")
  // خالی یعنی آستانه‌ای ثبت نشده — با «صفر» یکی نیست، پس رشتهٔ خالی می‌ماند
  const [minStock, setMinStock] = React.useState(
    editing?.minStock === null || editing?.minStock === undefined ? "" : String(editing.minStock),
  )
  const [location, setLocation] = React.useState(editing?.location ?? "")
  const [pending, setPending] = React.useState(false)

  const equipment = category === EQUIPMENT

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    try {
      const body = {
        name,
        unit,
        // خالی یعنی «این نقش بها را نگرفته». `Number("")` صفر است و بی‌صدا
        // بهای تمام‌شده را صفر می‌کرد، پس کلید اصلاً فرستاده نمی‌شود
        ...(unitCost === "" ? {} : { unitCost: Number(unitCost) }),
        category,
        // واحد خرید و نسبت با هم معنی دارند؛ سرور هم همین را `400` می‌کند
        purchaseUnit: purchaseUnit.trim() || null,
        packRatio: purchaseUnit.trim() ? Number(packRatio) : null,
        stock: equipment ? 0 : Number(stock),
        // «وسیله» موجودی ندارد پس آستانه هم ندارد؛ خالی صریحاً `null` می‌رود تا
        // پاک‌کردنِ آستانه واقعاً پاکش کند
        minStock: equipment || minStock === "" ? null : Number(minStock),
        location: equipment ? location.trim() || null : null,
      }
      if (editing) {
        await apiFetch(`/api/v1/consumables/${editing.id}`, { method: "PATCH", body })
        toast.success("قلم ویرایش شد — هزینه جدید فقط روی مصرف‌های بعدی اثر دارد")
      } else {
        await apiFetch("/api/v1/consumables", { method: "POST", body })
        toast.success("قلم ثبت شد")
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
        {/* اقدام اصلی سربرگ در طرح: کادر بنفش، نه دکمهٔ خنثی */}
        <Button variant="accent" className="h-[38px] rounded-[10px] px-4 text-[13px]">
          + قلم جدید
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش قلم انبار" : "قلم انبار جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ci-name">نام</Label>
              <Input id="ci-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ci-category">دسته</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="ci-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ci-unit">واحد مصرف (ویال، واحد، عدد)</Label>
              <Input id="ci-unit" value={unit} onChange={(e) => setUnit(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ci-cost">هزینهٔ هر واحد مصرف (ریال)</Label>
              <Input
                id="ci-cost"
                type="number"
                dir="ltr"
                min={0}
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                required
              />
            </div>
          </div>

          {!equipment && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ci-purchase">واحد خرید (جعبه)</Label>
                  <Input
                    id="ci-purchase"
                    value={purchaseUnit}
                    onChange={(e) => setPurchaseUnit(e.target.value)}
                    placeholder="خالی یعنی خرید و مصرف یکی است"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ci-ratio">هر واحد خرید چند واحد مصرف؟</Label>
                  <Input
                    id="ci-ratio"
                    type="number"
                    dir="ltr"
                    min={0}
                    step="0.001"
                    value={packRatio}
                    onChange={(e) => setPackRatio(e.target.value)}
                    disabled={!purchaseUnit.trim()}
                  />
                </div>
              </div>
              {/* پیش‌تر این توضیح در یک کارتِ کناریِ صفحه بود با مثالِ ثابتِ
                  «۱ جعبه = ۲ ویال» — یعنی شبیه یک تنظیمِ سراسری. نسبت برای هر
                  قلم فرق دارد، پس توضیح هم کنارِ همان دو فیلد می‌نشیند و مثالش
                  از مقدارِ همین فرم ساخته می‌شود */}
              <p className="rounded-[11px] bg-primary/10 px-[12px] py-[10px] text-[11px] text-accent-foreground">
                {purchaseUnit.trim() && Number(packRatio) > 0
                  ? `خرید ۱ ${purchaseUnit.trim()} یعنی ${toPersianDigits(String(packRatio))} ${
                      unit || "واحد مصرف"
                    } به موجودی اضافه می‌شود؛ مصرف هم فقط از همان کم می‌کند.`
                  : "موجودی همیشه به واحد مصرف نشان داده و کم می‌شود، پس بسته دست‌نخورده می‌ماند. خالی گذاشتن یعنی خرید و مصرف یکی است."}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ci-stock">موجودی (به واحد مصرف)</Label>
                  <Input
                    id="ci-stock"
                    type="number"
                    dir="ltr"
                    step="0.001"
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ci-min">حداقل موجودی</Label>
                  <Input
                    id="ci-min"
                    type="number"
                    dir="ltr"
                    min={0}
                    step="0.001"
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    placeholder="خالی یعنی آستانهٔ خودکار"
                  />
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                زیر این عدد، قلم «کسری» می‌شود و در نشانِ کنارِ «انبار» شمرده می‌شود. خالی
                یعنی آستانهٔ خودکار: یک بستهٔ کامل، یا پنج واحد وقتی بسته‌ای تعریف نشده.
              </p>
            </>
          )}

          {equipment && (
            <div className="space-y-1.5">
              <Label htmlFor="ci-location">تگ محل</Label>
              <Input
                id="ci-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="مثلاً واحد لیزر"
              />
            </div>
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
