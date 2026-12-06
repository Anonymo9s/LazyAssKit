"use client"

import * as React from "react"
import { CalendarClock } from "lucide-react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { EmptyState, Skeleton } from "@/components/design-bits"
import { toPersianDigits } from "@/lib/digits"
import { Button } from "@/components/ui/button"

type Doctor = { id: string; name: string }
type ShiftDef = { key: string; label: string; from: string; to: string }
type Cell = { providerId: string; weekday: number; shiftKey: string }
type Payload = {
  shifts: ShiftDef[]
  doctors: Doctor[]
  assignments: Cell[]
  canEdit: boolean
  /** از `tenants.config` می‌آید، نه ثابتِ داخل کلاینت */
  closedWeekdays: number[]
}

/** ستون‌ها به ترتیب هفتهٔ ایرانی؛ عدد همان `Date.getDay()` است */
const WEEK: { weekday: number; label: string }[] = [
  { weekday: 6, label: "شنبه" },
  { weekday: 0, label: "یک‌شنبه" },
  { weekday: 1, label: "دوشنبه" },
  { weekday: 2, label: "سه‌شنبه" },
  { weekday: 3, label: "چهارشنبه" },
  { weekday: 4, label: "پنج‌شنبه" },
  { weekday: 5, label: "جمعه" },
]

const keyOf = (c: Cell) => `${c.providerId}|${c.weekday}|${c.shiftKey}`

/**
 * برنامهٔ شیفت هفتگی پزشک‌ها — الگوی تکرارشونده، نه تاریخ‌به‌تاریخ.
 * **فقط راهنماست:** ثبت نوبت خارج از برنامه رد نمی‌شود (تصمیم مالک).
 */
export function ShiftSchedule() {
  const [data, setData] = React.useState<Payload | null>(null)
  const [picked, setPicked] = React.useState<Set<string>>(new Set())
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)

  React.useEffect(() => {
    apiFetch<Payload>("/api/v1/shift-schedule")
      .then((p) => {
        setData(p)
        // تخصیصِ روزی که بعداً تعطیل شده نه دیده می‌شود نه پاک‌شدنی است، ولی در
        // شمارنده‌ها می‌آمد و هر ذخیره دوباره به سرور می‌رفت — همین‌جا کنار می‌رود
        setPicked(new Set(p.assignments.filter((a) => !p.closedWeekdays.includes(a.weekday)).map(keyOf)))
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false))
  }, [])

  function toggle(providerId: string, weekday: number, shiftKey: string) {
    const k = keyOf({ providerId, weekday, shiftKey })
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
    setDirty(true)
  }

  async function save() {
    setSaving(true)
    try {
      const assignments = [...picked].map((k) => {
        const [providerId, weekday, shiftKey] = k.split("|")
        return { providerId: providerId!, weekday: Number(weekday), shiftKey: shiftKey! }
      })
      await apiFetch("/api/v1/shift-schedule", { method: "PUT", body: { assignments } })
      toast.success("برنامهٔ شیفت ذخیره شد")
      setDirty(false)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const canEdit = data?.canEdit ?? false
  const closed = data?.closedWeekdays ?? []

  if (loading) return <Skeleton className="h-48" />
  if (!data?.doctors.length) {
    return (
      <div className="rounded-2xl border bg-card">
        <EmptyState icon={CalendarClock}>هیچ پزشکی تعریف نشده است</EmptyState>
      </div>
    )
  }

  return (
    <section className="rounded-2xl border bg-card px-[22px] py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-heading text-[13.5px] font-medium">برنامهٔ شیفت پزشکان</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            راهنمای پذیرش — ثبت نوبت خارج از برنامه مسدود نمی‌شود
          </p>
        </div>
        {canEdit && (
          <Button size="sm" variant="outline" onClick={save} disabled={saving || !dirty}>
            {saving ? "در حال ذخیره…" : "ذخیرهٔ برنامه"}
          </Button>
        )}
      </div>

      {/* شبکهٔ طرح `6a`: ستون ارائه‌دهنده ۱۶۸، هفت ستون مساوی، قرص شیفت
          تمام‌عرض ۳۰ پیکسلی. جدول می‌ماند (معنای ردیف/ستون برای صفحه‌خوان)،
          فاصله‌ها با `padding` سلول ساخته می‌شوند نه `gap` */}
      <div className="mt-3.5 overflow-x-auto">
        <table className="w-full min-w-[46rem] table-fixed">
          <thead>
            <tr>
              <th className="w-[168px] pb-2.5 text-start text-[11px] font-normal text-muted-foreground">
                {toPersianDigits(String(data.doctors.length))} ارائه‌دهنده
              </th>
              {WEEK.map((d) => (
                <th key={d.weekday} className="px-[5px] pb-2.5 text-start">
                  <span
                    className={`block text-[12px] font-medium ${
                      closed.includes(d.weekday) ? "text-muted-foreground" : ""
                    }`}
                  >
                    {d.label}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.doctors.map((doc) => {
              const count = data.shifts.length
                ? WEEK.reduce(
                    (sum, d) =>
                      sum +
                      data.shifts.filter((s) =>
                        picked.has(keyOf({ providerId: doc.id, weekday: d.weekday, shiftKey: s.key })),
                      ).length,
                    0,
                  )
                : 0
              return (
                <tr key={doc.id} className="border-t">
                  <th scope="row" className="py-[5px] pe-2 text-start font-normal">
                    <span className="flex items-center gap-2.5">
                      <span className="flex size-8 flex-none items-center justify-center rounded-full bg-accent text-[12px] font-medium text-accent-foreground">
                        {doc.name.slice(0, 1)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium">{doc.name}</span>
                        <span className="block text-[10.5px] text-muted-foreground tabular-nums">
                          {toPersianDigits(String(count))} شیفت
                        </span>
                      </span>
                    </span>
                  </th>
                  {WEEK.map((d) =>
                    closed.includes(d.weekday) ? (
                      <td key={d.weekday} className="px-[5px] py-[5px]">
                        <div className="hatch-closed flex h-[65px] items-center justify-center rounded-[9px] border border-dashed text-[10.5px] text-muted-foreground">
                          تعطیل
                        </div>
                      </td>
                    ) : (
                      <td key={d.weekday} className="px-[5px] py-[5px]">
                        <div className="flex flex-col gap-[5px]">
                          {data.shifts.map((s) => {
                            const on = picked.has(
                              keyOf({ providerId: doc.id, weekday: d.weekday, shiftKey: s.key }),
                            )
                            return (
                              <button
                                key={s.key}
                                type="button"
                                disabled={!canEdit}
                                aria-pressed={on}
                                aria-label={`${doc.name} · ${d.label} · ${s.label}`}
                                onClick={() => toggle(doc.id, d.weekday, s.key)}
                                className={`h-[30px] rounded-[9px] text-[11px] transition-colors disabled:cursor-default ${
                                  on
                                    ? "border border-primary/45 bg-primary/16 font-medium text-accent-foreground"
                                    : "bg-muted text-muted-foreground enabled:hover:bg-surface-hover"
                                }`}
                              >
                                {s.label}
                              </button>
                            )
                          })}
                        </div>
                      </td>
                    ),
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* پانوشت طرح `6a`: راهنمای رنگ‌ها بعلاوهٔ شمار کل شیفت‌های هفته */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-3 text-[11.5px] text-muted-foreground">
        <span className="flex items-center gap-[9px]">
          <span className="size-4 rounded-[5px] border border-primary/45 bg-primary/16" aria-hidden />
          هست
        </span>
        <span className="flex items-center gap-[9px]">
          <span className="size-3.5 rounded-[5px] bg-muted" aria-hidden />
          نیست
        </span>
        <span className="flex items-center gap-[9px]">
          <span className="hatch-closed size-4 rounded-[5px] border border-dashed" aria-hidden />
          تعطیل
        </span>
        <span className="ms-auto tabular-nums">
          {toPersianDigits(String(picked.size))} شیفت در این هفته
        </span>
      </div>
    </section>
  )
}
