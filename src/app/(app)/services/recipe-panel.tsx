"use client"

// نسخهٔ مصرفی یک خدمت (طرح `5b`): «۱ ویال بعلاوهٔ ۱ سرنگ بعلاوهٔ ۱ جفت دستکش».
// مقدارها به **واحد مصرف**اند؛ ثبت هر جلسه همین‌ها را از موجودی کم می‌کند.
//
// در طرح این یک **پانل همیشه‌روی‌صفحه** کنار جدول است، نه دیالوگ — مثل پانل
// «افزودن نوبت» در `3b`. نسخهٔ دیالوگی حذف شد.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { toLatinDigits, toPersianDigits } from "@/lib/digits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

// `stock` اختیاری است: مسیر نسخه موجودی را فقط به نقش‌های انبارداری می‌دهد،
// پس نقش «لاین» ترکیب نسخه را می‌بیند بدون عدد موجودی
/** زیر این شمار جلسه، جعبهٔ ظرفیت کهربایی و «هشدار» می‌شود */
const LOW_SESSIONS = 10

type RecipeLine = {
  itemId: string
  qty: string
  name: string
  unit: string
  category?: string | null
  stock?: number | null
}
type ConsumableItem = { id: string; name: string; unit: string; category?: string | null; stock?: number | null }

/**
 * دو بخشِ جدا (تصمیم مالک ۲۰۲۶-۱۰-۰۵): «مواد» و «مصرفی». «وسایل» موجودی ندارد و
 * با ثبت خدمت کم نمی‌شود، پس اصلاً در نسخه نمی‌آید. قلمِ بی‌دسته زیر «مصرفی».
 */
const SECTIONS = [
  { key: "مواد", label: "مواد" },
  { key: "مصرفی", label: "مصرفی" },
] as const
const sectionOf = (category: string | null | undefined) => (category === "مواد" ? "مواد" : "مصرفی")

export function RecipePanel({
  service,
  canEdit,
  onClose,
  onSaved,
}: {
  service: { id: string; name: string } | null
  /** فهرست نقشِ `PUT /services/[id]/recipe` — نسخه برای بقیه فقط خواندنی است */
  canEdit: boolean
  onClose: () => void
  /** بج «n قلم» جدول از کش والد می‌آید، پس بعد از ذخیره باید تازه شود */
  onSaved: (serviceId: string, rows: { itemId: string; qty: number }[]) => void
}) {
  return (
    <aside className="flex w-full flex-none flex-col gap-[13px] rounded-2xl border border-primary/30 bg-card p-[18px] lg:w-[378px]">
      {service ? (
        <RecipeEditor
          key={service.id}
          service={service}
          canEdit={canEdit}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-[13px] border border-dashed p-6 text-center text-[12px] text-muted-foreground">
          یک خدمت را از جدول انتخاب کنید تا نسخهٔ مصرفش باز شود
        </div>
      )}
    </aside>
  )
}

function RecipeEditor({
  service,
  canEdit,
  onClose,
  onSaved,
}: {
  service: { id: string; name: string }
  canEdit: boolean
  onClose: () => void
  onSaved: (serviceId: string, rows: { itemId: string; qty: number }[]) => void
}) {
  const [lines, setLines] = React.useState<RecipeLine[]>([])
  const [items, setItems] = React.useState<ConsumableItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [pending, setPending] = React.useState(false)

  // این جزء با `key={service.id}` سوار می‌شود، پس `loading` اولیه کافی است و
  // لازم نیست داخل `effect` صدا زده شود (`setState` همزمان در `effect` را
  // `lint` این ریپو رد می‌کند)
  React.useEffect(() => {
    apiFetch<{ itemId: string; qty: number; name: string; unit: string; category?: string | null; stock?: number }[]>(
      `/api/v1/services/${service.id}/recipe`,
    )
      .then((rows) => setLines(rows.map((r) => ({ ...r, qty: String(r.qty) }))))
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false))
    apiFetch<ConsumableItem[]>("/api/v1/consumables")
      .then((rows) => setItems(rows.filter((i) => i.category !== "وسایل")))
      .catch((e: Error) => toast.error(e.message))
  }, [service.id])

  function add(itemId: string) {
    const item = items.find((i) => i.id === itemId)
    if (!item || lines.some((l) => l.itemId === item.id)) return
    setLines([
      ...lines,
      { itemId: item.id, qty: "1", name: item.name, unit: item.unit, category: item.category, stock: item.stock },
    ])
  }

  async function save() {
    // مقدار در `state` متن است تا بشود «۱.» و بعد «۱.۵» تایپ کرد؛ تبدیل به عدد
    // فقط همین‌جا انجام می‌شود
    const items = lines.map((l) => ({ itemId: l.itemId, qty: Number(toLatinDigits(l.qty)) }))
    const bad = items.find((i) => !Number.isFinite(i.qty) || i.qty <= 0)
    if (bad) return toast.error("مقدار هر قلم باید عددی بزرگ‌تر از صفر باشد")
    setPending(true)
    try {
      await apiFetch(`/api/v1/services/${service.id}/recipe`, { method: "PUT", body: { items } })
      toast.success("نسخه ذخیره شد")
      onSaved(service.id, items)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  // موجودیِ نمایش‌داده‌شده از خودِ نسخه می‌آید؛ قلم تازه‌افزوده از فهرست انبار
  // `null` یعنی «این نقش موجودی را نمی‌بیند» — با صفر یکی نیست
  const stockOf = (l: RecipeLine): number | null => {
    const v = items.find((i) => i.id === l.itemId)?.stock ?? l.stock
    return typeof v === "number" ? v : null
  }
  // طرح `5b` می‌گوید «برای ۴۰ جلسهٔ دیگر کافی است» — یعنی قلمِ **تنگ‌کننده** و
  // شمار جلسه‌های باقی‌مانده، نه فقط هشدار «کم است». همان قلم اول تمام می‌شود.
  const binding = lines.reduce<{ name: string; sessions: number } | null>((worst, l) => {
    const q = Number(toLatinDigits(l.qty))
    const have = stockOf(l)
    if (have === null || !Number.isFinite(q) || q <= 0) return worst
    const sessions = Math.floor(have / q)
    return !worst || sessions < worst.sessions ? { name: l.name, sessions } : worst
  }, null)

  const available = items.filter((i) => !lines.some((l) => l.itemId === i.id))

  if (loading) {
    return <p className="py-6 text-center text-[12px] text-muted-foreground">در حال بارگذاری…</p>
  }

  return (
    <>
      <div>
        <div className="truncate text-[15px] font-medium">{service.name}</div>
        <div className="mt-[5px] text-[11px] text-muted-foreground">
          نسخهٔ مصرف — به ازای هر بیمار، به واحد مصرف
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[8px] overflow-y-auto">
        {items.length === 0 && lines.length === 0 && canEdit && (
          <p className="rounded-[12px] border border-dashed px-[14px] py-[13px] text-center text-[11.5px] text-muted-foreground">
            انبار خالی است — اول از صفحهٔ «انبار» قلم ثبت کنید.
          </p>
        )}
        {SECTIONS.map((section) => {
          const sectionAvailable = available.filter((i) => sectionOf(i.category) === section.key)
          return (
            <section key={section.key} className="flex flex-col gap-[8px]">
              <h3 className="pt-[4px] text-[12px] font-medium text-secondary-foreground">{section.label}</h3>
              {lines.filter((l) => sectionOf(l.category) === section.key).map((line) => (
                <div
                  key={line.itemId}
                  className="flex items-center gap-[12px] rounded-[13px] bg-muted px-[14px] py-[12px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{line.name}</div>
                    <div className="mt-[3px] truncate text-[10.5px] text-muted-foreground">
                      {stockOf(line) === null
                        ? line.unit
                        : `موجودی ${toPersianDigits(String(stockOf(line)))} ${line.unit}`}
                    </div>
                  </div>
                  <Input
                    aria-label={`مقدار ${line.name}`}
                    inputMode="decimal"
                    readOnly={!canEdit}
                    dir="ltr"
                    className="h-[38px] w-[72px] rounded-[10px] border-0 bg-card py-0 text-center text-[12px] md:text-[12px]"
                    value={line.qty}
                    onChange={(e) =>
                      setLines(
                        lines.map((l) => (l.itemId === line.itemId ? { ...l, qty: e.target.value } : l)),
                      )
                    }
                  />
                  <span className="w-[38px] flex-none text-[10.5px] text-muted-foreground">
                    {line.unit}
                  </span>
                  {canEdit && (
                  <button
                    type="button"
                    aria-label={`حذف ${line.name}`}
                    onClick={() => setLines(lines.filter((l) => l.itemId !== line.itemId))}
                    className="flex-none text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                  >
                    حذف
                  </button>
                  )}
                </div>
              ))}
              {canEdit && sectionAvailable.length > 0 && (
                <Select value="" onValueChange={add}>
                  <SelectTrigger
                    aria-label={`افزودن ${section.label} از انبار`}
                    className="h-[42px] w-full rounded-[12px] border bg-transparent text-[12px] text-muted-foreground data-[size=default]:h-[42px]"
                  >
                    <SelectValue placeholder={`+ افزودن ${section.label}`} />
                  </SelectTrigger>
                  <SelectContent>
                    {sectionAvailable.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </section>
          )
        })}
      </div>

      <div className="rounded-[13px] border border-primary/[0.22] bg-primary/[0.09] px-[15px] py-[13px]">
        <div className="text-[12px] font-medium text-accent-foreground">با ثبت هر جلسه</div>
        <p className="mt-[6px] text-[11px] text-secondary-foreground">
          {lines.length === 0
            ? "نسخه‌ای ثبت نشده — ثبت این خدمت هیچ قلمی از انبار کم نمی‌کند."
            : lines
                .map(
                  (l) =>
                    stockOf(l) === null
                      ? `${toPersianDigits(l.qty)} ${l.unit} ${l.name}`
                      : `${toPersianDigits(l.qty)} ${l.unit} از ${toPersianDigits(
                          String(stockOf(l)),
                        )} ${l.unit} ${l.name}`,
                )
                .join(" · ")}
        </p>
      </div>

      {/* موجودیِ فراوان هشدار نیست — کادر کهربایی فقط زیر آستانه می‌آید، بالاترش
          همان جمله با کادر خنثی. هشداری که همیشه روشن است هشدار نیست */}
      {binding && (
        <div
          className={`rounded-[13px] border px-[14px] py-[12px] ${
            binding.sessions <= LOW_SESSIONS
              ? "border-status-booked/30 bg-status-booked/[0.06]"
              : "border-border bg-muted"
          }`}
        >
          <div
            className={`text-[11.5px] font-medium ${
              binding.sessions <= LOW_SESSIONS ? "text-status-booked-fg" : "text-secondary-foreground"
            }`}
          >
            {binding.sessions <= LOW_SESSIONS ? "هشدار موجودی" : "ظرفیت موجودی"}
          </div>
          <p className="mt-[5px] text-[11px] text-secondary-foreground">
            {/* موجودی منفی مجاز است (کسر به صفر گیر نمی‌کند)، پس `<= 0` نه `=== 0` */}
            {binding.sessions <= 0
              ? `با این نسخه، ${binding.name} حتی برای یک جلسه هم کافی نیست.`
              : `با این نسخه، ${binding.name} برای ${toPersianDigits(String(binding.sessions))} جلسهٔ دیگر کافی است.`}
          </p>
        </div>
      )}

      <div className="flex gap-[9px]">
        {canEdit && (
          <Button
            type="button"
            variant="accent"
            disabled={pending}
            onClick={save}
            className="h-[44px] flex-1 rounded-[12px] text-[13px]"
          >
            {pending ? "در حال ذخیره…" : "ذخیرهٔ نسخه"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={onClose}
          className={`h-[44px] rounded-[12px] bg-muted text-[12.5px] ${canEdit ? "w-[88px]" : "flex-1"}`}
        >
          {canEdit ? "انصراف" : "بستن"}
        </Button>
      </div>
    </>
  )
}
