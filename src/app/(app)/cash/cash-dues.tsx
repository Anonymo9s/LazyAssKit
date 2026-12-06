"use client"

import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"

type Bucket = "overdue" | "week" | "later"
type Due = {
  id: string
  dueDate: string
  method: "cheque" | "credit"
  reference: string | null
  amount: number
  patientName: string
}

const BUCKETS: { id: Bucket; label: string }[] = [
  { id: "overdue", label: "عقب‌افتاده" },
  { id: "week", label: "این هفته" },
  { id: "later", label: "بعد از این هفته" },
]

/** فهرست سررسید. دکمهٔ تبدیل به نقد ندارد. */
export function CashDues() {
  const [bucket, setBucket] = React.useState<Bucket>("week")
  const [rows, setRows] = React.useState<Due[] | null>(null)

  React.useEffect(() => {
    let gone = false
    apiFetch<{ rows: Due[] }>(`/api/v1/cash/dues?bucket=${bucket}`)
      .then((d) => {
        if (!gone) setRows(d.rows)
      })
      .catch((e: Error) => {
        if (!gone) {
          setRows([])
          toast.error(e.message)
        }
      })
    return () => {
      gone = true
    }
  }, [bucket])

  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] py-3">
        <h2 className="text-[13px] font-medium">سررسید چک و نسیه</h2>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={bucket === b.id}
              onClick={() => setBucket(b.id)}
              className={`rounded-md px-2.5 py-1 text-[11.5px] ${
                bucket === b.id ? "bg-card font-medium" : "text-muted-foreground"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
      {!rows ? (
        <p className="px-[18px] pb-4 text-[12px] text-muted-foreground">در حال خواندن…</p>
      ) : rows.length === 0 ? (
        <p className="px-[18px] pb-4 text-[12px] text-muted-foreground">در این بازه چک یا نسیه‌ای نیست.</p>
      ) : (
        <ul className="flex flex-col gap-2 px-[18px] pb-4">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 rounded-[12px] bg-muted px-[13px] py-[10px] text-[12.5px]">
              <span className="min-w-0 flex-1 truncate">
                {row.patientName}
                <span className="text-muted-foreground">
                  {" "}
                  · {PAYMENT_METHOD_LABEL[row.method]}
                  {row.reference ? ` · ${toPersianDigits(row.reference)}` : ""}
                </span>
              </span>
              <span className="text-muted-foreground">{formatJalali(`${row.dueDate}T12:00:00+03:30`)}</span>
              <span className="font-medium tabular-nums">{formatRial(row.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
