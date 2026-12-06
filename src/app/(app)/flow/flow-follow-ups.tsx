"use client"

// پیگیری کوتاه روی میز کار امروز — لینک به کار کامل /recalls.
import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"

type RecallRow = {
  id: string
  patientName: string
  kind: string
  dueDate: string
  state: string
}

const KIND: Record<string, string> = {
  touch_up: "ترمیم",
  repeat: "تزریق دوم",
  rebook: "نوبت مجدد",
}

export function FlowFollowUps() {
  const [rows, setRows] = React.useState<RecallRow[] | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    let dropped = false
    apiFetch<{ rows: RecallRow[]; upcoming: RecallRow[] }>("/api/v1/recalls?pageSize=5")
      .then((d) => {
        if (dropped) return
        const list = [...(d.upcoming ?? []), ...(d.rows ?? [])]
        const seen = new Set<string>()
        const unique = list.filter((r) => {
          if (seen.has(r.id)) return false
          seen.add(r.id)
          return r.state === "open" || r.state === "snoozed"
        })
        setRows(unique.slice(0, 5))
        setError(null)
      })
      .catch((e: Error) => {
        if (!dropped) {
          setRows(null)
          setError(e.message)
          toast.error(e.message)
        }
      })
    return () => {
      dropped = true
    }
  }, [attempt])

  return (
    <section className="overflow-hidden rounded-2xl border bg-card">
      <div className="flex items-baseline justify-between gap-2 px-[18px] py-[15px]">
        <div>
          <h2 className="text-[13.5px] font-medium">پیگیری کوتاه</h2>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">پنج مورد باز بعدی</p>
        </div>
        <Link href="/recalls" className="text-[11px] text-primary hover:underline">
          همهٔ پیگیری‌ها
        </Link>
      </div>
      {error ? (
        <div role="alert" className="flex flex-col items-center gap-2 border-t px-4 py-4 text-center">
          <p className="text-[11px] text-muted-foreground">پیگیری‌ها بارگذاری نشد</p>
          <button
            type="button"
            onClick={() => {
              setError(null)
              setRows(null)
              setAttempt((n) => n + 1)
            }}
            className="text-[11px] font-medium text-primary hover:underline"
          >
            تلاش دوباره
          </button>
        </div>
      ) : !rows ? (
        <p className="border-t px-4 py-4 text-center text-[11px] text-muted-foreground">در حال خواندن…</p>
      ) : rows.length === 0 ? (
        <p className="border-t px-4 py-4 text-center text-[11px] text-muted-foreground">پیگیری بازی نیست</p>
      ) : (
        <ul className="divide-y border-t text-[12.5px]">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 px-[18px] py-2.5">
              <span className="truncate">{r.patientName}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {KIND[r.kind] ?? r.kind} · {toPersianDigits(formatJalali(r.dueDate))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
