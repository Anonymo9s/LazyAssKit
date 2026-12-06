"use client"

// فرم تنظیمات کلینیک — تنها راه عوض‌کردن `tenants.config` بدون `SQL` خام.
// شکل داده دقیقاً همان چیزی است که `parseSchedule` و `magazineUrl` می‌خوانند.
import * as React from "react"
import { toast } from "sonner"
import { CalendarOff, Plus, X } from "lucide-react"
import { SmsSettings } from "./sms-settings"
import { SmsTemplatesSettings } from "./sms-templates-settings"
import { CustomFieldsSettings } from "./custom-fields-settings"

import { apiFetch } from "@/components/fetcher"
import { EmptyState, ListCard, PageHeader, Skeleton } from "@/components/design-bits"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { TimePicker } from "@/components/time-picker"
import { formatJalaliDay, toIsoDateOnly } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type Shift = { key: string; label: string; from: string; to: string }
type Settings = {
  shifts: Shift[]
  closedWeekdays: number[]
  closedDates: string[]
  load: { quiet: number; busy: number; reference: number }
  magazineBaseUrl: string
}

/** شمارهٔ `Date.getDay()` — یکشنبه صفر. چیدمان نمایش از شنبه شروع می‌شود */
const WEEKDAYS: [number, string][] = [
  [6, "شنبه"],
  [0, "یکشنبه"],
  [1, "دوشنبه"],
  [2, "سه‌شنبه"],
  [3, "چهارشنبه"],
  [4, "پنجشنبه"],
  [5, "جمعه"],
]

/** `YYYY-MM-DD` بدون ساعت است؛ `new Date` روی رشته نیمه‌شبِ `UTC` می‌دهد و در
 *  مرورگرِ عقب‌تر از `UTC` روز را یکی عقب می‌برد — همان الگوی `design-bits` */
const jalali = (iso: string) => formatJalaliDay(iso)

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <ListCard className="p-[18px]">
      <div className="mb-3">
        <h2 className="font-heading text-[15px] font-medium">{title}</h2>
        {hint && <p className="mt-1 text-[12.5px] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </ListCard>
  )
}

export function SettingsView() {
  const [form, setForm] = React.useState<Settings | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [holiday, setHoliday] = React.useState<Date | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    let alive = true
    apiFetch<Settings>("/api/v1/tenant-settings")
      .then((s) => {
        if (!alive) return
        setForm(s)
        setLoadError(null)
      })
      .catch((e: Error) => {
        if (!alive) return
        setLoadError(e.message)
        toast.error(e.message)
      })
    return () => {
      alive = false
    }
  }, [attempt])

  if (loadError && !form) {
    return (
      <div className="flex flex-col">
        <PageHeader eyebrow="فقط مدیریت" title="تنظیمات کلینیک" />
        <div className="flex flex-col items-center gap-3 px-[26px] py-16 text-center">
          <p className="text-[13.5px] font-medium">تنظیمات کلینیک بارگذاری نشد</p>
          <p className="max-w-md text-[12px] text-muted-foreground">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoadError(null)
              setAttempt((n) => n + 1)
            }}
          >
            تلاش دوباره
          </Button>
        </div>
      </div>
    )
  }

  if (!form) {
    return (
      <div className="flex flex-col">
        <PageHeader eyebrow="فقط مدیریت" title="تنظیمات کلینیک" />
        <div className="px-[26px] py-5">
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    )
  }

  const patch = (part: Partial<Settings>) => setForm({ ...form, ...part })
  const setShift = (index: number, part: Partial<Shift>) =>
    patch({ shifts: form.shifts.map((s, i) => (i === index ? { ...s, ...part } : s)) })

  const addHoliday = () => {
    if (!holiday) return
    const iso = toIsoDateOnly(holiday)
    if (!form.closedDates.includes(iso)) patch({ closedDates: [...form.closedDates, iso].sort() })
    setHoliday(null)
  }

  const save = () => {
    setSaving(true)
    apiFetch<Settings & { removedAssignments?: number }>("/api/v1/tenant-settings", {
      method: "PATCH",
      body: form,
    })
      .then((saved) => {
        setForm(saved)
        // عوض‌کردن کلید شیفت، خانه‌های همان کلید را از برنامهٔ هفتگی می‌بَرد —
        // بی‌صدا بردنش یعنی مدیر فکر کند برنامه سر جایش است
        toast.success(
          saved.removedAssignments
            ? `تنظیمات ذخیره شد — ${toPersianDigits(String(saved.removedAssignments))} خانهٔ برنامهٔ شیفت که کلیدش دیگر وجود ندارد پاک شد`
            : "تنظیمات ذخیره شد",
        )
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setSaving(false))
  }

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="فقط مدیریت" title="تنظیمات کلینیک">
        <Button onClick={save} disabled={saving}>
          {saving ? "در حال ذخیره…" : "ذخیره"}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-4 px-[26px] py-5">
        <Section
          title="شیفت‌ها"
          hint="ساعت شیفت برای کل کلینیک است، نه برای هر لاین یا ارائه‌دهنده. کلید شیفت در برنامهٔ شیفت هفتگی استفاده می‌شود؛ عوض‌کردن یا حذفِ کلید، خانه‌های همان کلید را از برنامهٔ هفتگی پاک می‌کند."
        >
          <div className="flex flex-col gap-3">
            {form.shifts.map((shift, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <div className="w-32 space-y-1.5">
                  <Label htmlFor={`s-label-${index}`}>نام</Label>
                  <Input
                    id={`s-label-${index}`}
                    value={shift.label}
                    onChange={(e) => setShift(index, { label: e.target.value })}
                  />
                </div>
                <div className="w-28 space-y-1.5">
                  <Label htmlFor={`s-key-${index}`}>کلید</Label>
                  <Input
                    id={`s-key-${index}`}
                    dir="ltr"
                    value={shift.key}
                    onChange={(e) => setShift(index, { key: e.target.value })}
                  />
                </div>
                {/* `input[type=time]` بومی `03:00 P` لاتین نشان می‌داد؛
                    `TimePicker` همان `HH:mm` را با رقم فارسی می‌گیرد */}
                <div className="w-44 space-y-1.5">
                  <Label htmlFor={`s-from-${index}`}>از ساعت</Label>
                  <TimePicker
                    id={`s-from-${index}`}
                    value={shift.from}
                    onChange={(from) => setShift(index, { from })}
                  />
                </div>
                <div className="w-44 space-y-1.5">
                  <Label htmlFor={`s-to-${index}`}>تا ساعت</Label>
                  <TimePicker
                    id={`s-to-${index}`}
                    value={shift.to}
                    onChange={(to) => setShift(index, { to })}
                  />
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`حذف شیفت ${shift.label}`}
                  disabled={form.shifts.length < 2}
                  onClick={() => patch({ shifts: form.shifts.filter((_, i) => i !== index) })}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  patch({ shifts: [...form.shifts, { key: "", label: "", from: "09:00", to: "15:00" }] })
                }
              >
                <Plus className="size-4" />
                شیفت تازه
              </Button>
            </div>
          </div>
        </Section>

        <Section title="روزهای تعطیل هفتگی" hint="این روزها در تقویم نوبت‌ها بسته نشان داده می‌شوند.">
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map(([day, name]) => {
              const closed = form.closedWeekdays.includes(day)
              return (
                <Button
                  key={day}
                  variant={closed ? "default" : "outline"}
                  size="sm"
                  aria-pressed={closed}
                  onClick={() =>
                    patch({
                      closedWeekdays: closed
                        ? form.closedWeekdays.filter((d) => d !== day)
                        : [...form.closedWeekdays, day].sort((a, b) => a - b),
                    })
                  }
                >
                  {name}
                </Button>
              )
            })}
          </div>
        </Section>

        <Section title="تعطیلی‌های تاریخ‌دار" hint="تعطیلی‌های خاص، جدا از الگوی هفتگی.">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-[170px] space-y-1.5">
                <Label htmlFor="holiday">تاریخ</Label>
                <JalaliDatePicker id="holiday" value={holiday} onChange={setHoliday} />
              </div>
              <Button variant="outline" size="sm" onClick={addHoliday} disabled={!holiday}>
                <Plus className="size-4" />
                افزودن
              </Button>
            </div>
            {form.closedDates.length === 0 ? (
              <EmptyState icon={CalendarOff}>تعطیلی تاریخ‌داری ثبت نشده است</EmptyState>
            ) : (
              <div className="flex flex-wrap gap-2">
                {form.closedDates.map((date) => (
                  <span
                    key={date}
                    className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[12.5px]"
                  >
                    {jalali(date)}
                    <button
                      type="button"
                      aria-label={`حذف ${jalali(date)}`}
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        patch({ closedDates: form.closedDates.filter((d) => d !== date) })
                      }
                    >
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section
          title="نمایش شلوغی"
          hint="فقط رنگ و نوارِ کارت شیفت را تعیین می‌کند؛ هیچ‌کدام سقف ثبت نوبت نیستند."
        >
          <div className="flex flex-wrap gap-3">
            {(
              [
                ["quiet", "تا این تعداد: خلوت"],
                ["busy", "از این تعداد: شلوغ"],
                ["reference", "مبنای نمایش (مخرج)"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="w-44 space-y-1.5">
                <Label htmlFor={`load-${key}`}>{label}</Label>
                <Input
                  id={`load-${key}`}
                  type="number"
                  dir="ltr"
                  min={key === "reference" ? 1 : 0}
                  value={form.load[key]}
                  onChange={(e) =>
                    patch({ load: { ...form.load, [key]: Number(e.target.value) || 0 } })
                  }
                />
              </div>
            ))}
          </div>
        </Section>

        <Section
          title="پیامک"
          hint="خط‌ها، قیمت قطعه، و روشن/خاموش پیامک‌های عملیاتی. ذخیرهٔ این بخش جداست چون شماره‌ها با فهرست زندهٔ سرویس‌دهنده سنجیده می‌شوند."
        >
          <SmsSettings />
        </Section>

        <Section
          title="قالب‌های پیامک پیگیری"
          hint="پنج متن عملیاتی: یادآوری نوبت، ترمیم، تزریق دوم، نوبت مجدد، و تشکر نظرسنجی. ذخیره جدا از شیفت‌هاست."
        >
          <SmsTemplatesSettings />
        </Section>

        <Section
          title="فیلدهای سفارشی"
          hint="فیلدهای اضافهٔ پروندهٔ بیمار، ثبت خدمت و نوبت. ذخیرهٔ این بخش جداست و هر تغییر همان لحظه اعمال می‌شود."
        >
          <CustomFieldsSettings />
        </Section>

        <Section title="مجله" hint="پایهٔ نشانی عمومی مقاله‌ها. خالی یعنی مقدار متغیر محیطی.">
          <div className="w-full max-w-md space-y-1.5">
            <Label htmlFor="magazine">نشانی پایه</Label>
            <Input
              id="magazine"
              dir="ltr"
              placeholder="https://example.ir/magazine"
              value={form.magazineBaseUrl}
              onChange={(e) => patch({ magazineBaseUrl: e.target.value })}
            />
          </div>
        </Section>
      </div>
    </div>
  )
}
