"use client"

// مدیریت فیلدهای سفارشی (فاز ۶). مسیرهای `GET/POST /custom-fields` و
// `PATCH /custom-fields/:id` از قبل بودند و فرم‌های پرونده، نوبت و ثبت خدمت
// همین تعریف‌ها را می‌خوانند — فقط صفحه‌ای برای ساختن و خاموش‌کردنشان نبود.
//
// کلید، موجودیت و نوع بعد از ساخت عوض نمی‌شوند (سرور `400` می‌دهد) چون
// مقدارهای ذخیره‌شده به آن‌ها بسته‌اند. «حذف» هم نیست: غیرفعال‌کردن فیلد را از
// فرم‌ها برمی‌دارد و داده‌های قبلی را نگه می‌دارد.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type Entity = "patient" | "service_record" | "appointment"
type FieldType = "text" | "number" | "select" | "multiselect" | "date" | "boolean"
type Def = {
  id: string
  entity: Entity
  key: string
  label: string
  fieldType: FieldType
  options: string[] | null
  required: boolean
  active: boolean
}

const ENTITY_LABEL: Record<Entity, string> = {
  patient: "پروندهٔ بیمار",
  service_record: "ثبت خدمت",
  appointment: "نوبت",
}
const TYPE_LABEL: Record<FieldType, string> = {
  text: "متن",
  number: "عدد",
  select: "انتخابی (یک گزینه)",
  multiselect: "انتخابی (چند گزینه)",
  date: "تاریخ",
  boolean: "بله/خیر",
}
const hasOptions = (t: FieldType) => t === "select" || t === "multiselect"
const selectClass = "h-[38px] w-full rounded-[10px] border bg-background px-3 text-[13px]"

export function CustomFieldsSettings() {
  const [entity, setEntity] = React.useState<Entity>("patient")
  const [defs, setDefs] = React.useState<Def[]>([])
  const [busy, setBusy] = React.useState(false)
  const [label, setLabel] = React.useState("")
  const [key, setKey] = React.useState("")
  const [fieldType, setFieldType] = React.useState<FieldType>("text")
  const [options, setOptions] = React.useState("")
  const [required, setRequired] = React.useState(false)

  const load = React.useCallback(() => {
    apiFetch<Def[]>(`/api/v1/custom-fields?entity=${entity}`)
      .then(setDefs)
      .catch((e: Error) => toast.error(e.message))
  }, [entity])
  React.useEffect(load, [load])

  const optionList = options
    .split(/[,،\n]/)
    .map((o) => o.trim())
    .filter(Boolean)
  const valid =
    label.trim() !== "" &&
    /^[a-z][a-z0-9_]{1,40}$/.test(key) &&
    (!hasOptions(fieldType) || optionList.length > 0)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    try {
      await apiFetch("/api/v1/custom-fields", {
        method: "POST",
        body: {
          entity,
          key,
          label: label.trim(),
          fieldType,
          required,
          ...(hasOptions(fieldType) ? { options: optionList } : {}),
        },
      })
      toast.success("فیلد ساخته شد")
      setLabel("")
      setKey("")
      setOptions("")
      setRequired(false)
      load()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function update(def: Def, body: Partial<Pick<Def, "active" | "required" | "label">>) {
    setBusy(true)
    try {
      await apiFetch(`/api/v1/custom-fields/${def.id}`, { method: "PATCH", body })
      load()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function rename(def: Def) {
    const next = window.prompt("برچسب تازه", def.label)?.trim()
    if (next && next !== def.label) update(def, { label: next })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5" role="tablist">
        {(Object.keys(ENTITY_LABEL) as Entity[]).map((e) => (
          <button
            key={e}
            type="button"
            role="tab"
            aria-selected={entity === e}
            onClick={() => setEntity(e)}
            className={`min-h-[38px] rounded-[10px] border px-3 text-[12.5px] ${
              entity === e ? "border-primary bg-primary/8 font-medium" : "text-muted-foreground"
            }`}
          >
            {ENTITY_LABEL[e]}
          </button>
        ))}
      </div>

      {defs.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">برای {ENTITY_LABEL[entity]} فیلد سفارشی تعریف نشده است.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {defs.map((d) => (
            <li
              key={d.id}
              className={`flex flex-wrap items-center gap-2 rounded-[11px] bg-muted px-3 py-2 text-[12.5px] ${
                d.active ? "" : "opacity-60"
              }`}
            >
              <span className="font-medium">{d.label}</span>
              <span dir="ltr" className="text-[11px] text-muted-foreground">
                {d.key}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {TYPE_LABEL[d.fieldType]}
                {d.options?.length ? ` · ${d.options.join("، ")}` : ""}
                {d.required ? " · الزامی" : ""}
                {d.active ? "" : " · غیرفعال"}
              </span>
              <span className="ms-auto flex gap-1">
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => rename(d)}>
                  تغییر برچسب
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => update(d, { required: !d.required })}>
                  {d.required ? "اختیاری شود" : "الزامی شود"}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => update(d, { active: !d.active })}>
                  {d.active ? "غیرفعال" : "فعال"}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={create} className="grid gap-3 border-t pt-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cf-label">برچسب (نمایش در فرم)</Label>
          <Input id="cf-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="مثلاً: کد ملی" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cf-key">کلید (انگلیسی، بعداً عوض نمی‌شود)</Label>
          <Input
            id="cf-key"
            dir="ltr"
            value={key}
            onChange={(e) => setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
            placeholder="national_id"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cf-type">نوع</Label>
          <select
            id="cf-type"
            className={selectClass}
            value={fieldType}
            onChange={(e) => setFieldType(e.target.value as FieldType)}
          >
            {(Object.keys(TYPE_LABEL) as FieldType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        {hasOptions(fieldType) && (
          <div className="space-y-1.5">
            <Label htmlFor="cf-options">گزینه‌ها (با ویرگول جدا کنید)</Label>
            <Input id="cf-options" value={options} onChange={(e) => setOptions(e.target.value)} />
          </div>
        )}
        <label className="flex items-center gap-2 text-[12.5px] sm:col-span-2">
          <input
            type="checkbox"
            checked={required}
            onChange={(e) => setRequired(e.target.checked)}
            className="size-4 accent-primary"
          />
          الزامی
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy || !valid}>
            افزودن فیلد به {ENTITY_LABEL[entity]}
          </Button>
        </div>
      </form>
    </div>
  )
}
