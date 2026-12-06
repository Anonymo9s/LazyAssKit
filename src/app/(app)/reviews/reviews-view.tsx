"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { EmptyState, PageHeader, Skeleton } from "@/components/design-bits"
import { Button } from "@/components/ui/button"
import { formatJalaliLong } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { MessageSquareHeart } from "lucide-react"

type Row = {
  id: string
  rating: number | null
  comment: string | null
  submittedAt: string | null
  surveyUrl: string | null
  patientName: string
  patientId: string
}

export function ReviewsView() {
  const [rows, setRows] = React.useState<Row[] | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    let alive = true
    apiFetch<{ rows: Row[] }>("/api/v1/reviews?pageSize=50")
      .then((d) => {
        if (!alive) return
        setRows(d.rows)
        setError(null)
      })
      .catch((e: Error) => {
        if (!alive) return
        setError(e.message)
        toast.error(e.message)
      })
    return () => {
      alive = false
    }
  }, [attempt])

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="بازخورد بیمار" title="نظرات" />
      <div className="px-[26px] py-5">
        {error ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-2xl border bg-card py-12 text-center"
          >
            <p className="text-[13.5px] font-medium">نظرات بارگذاری نشد</p>
            <p className="max-w-md px-4 text-[12px] text-muted-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null)
                setRows(null)
                setAttempt((n) => n + 1)
              }}
            >
              تلاش دوباره
            </Button>
          </div>
        ) : !rows ? (
          <Skeleton className="h-48" />
        ) : rows.length === 0 ? (
          <EmptyState icon={MessageSquareHeart}>هنوز نظر یا لینک نظرسنجی نیست</EmptyState>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {rows.map((r) => (
              <li key={r.id} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/patients/${r.patientId}`} className="text-sm font-medium hover:underline">
                    {r.patientName}
                  </Link>
                  <span className="text-[11px] text-muted-foreground">
                    {r.submittedAt ? formatJalaliLong(r.submittedAt) : ""}
                  </span>
                </div>
                <div className="mt-1 text-sm">
                  {r.submittedAt ? (
                    <>
                      {r.rating != null ? toPersianDigits(String(r.rating)) + " از ۵" : "—"}
                      {r.comment ? ` · ${r.comment}` : ""}
                    </>
                  ) : (
                    <span className="text-muted-foreground">لینک ساخته شد، پیامک نرفت</span>
                  )}
                </div>
                {r.surveyUrl && (
                  <button
                    type="button"
                    className="mt-2 text-[12px] text-accent-foreground underline"
                    onClick={() => {
                      void navigator.clipboard.writeText(r.surveyUrl!).then(
                        () => toast.success("لینک کپی شد"),
                        () => toast.error("کپی لینک انجام نشد"),
                      )
                    }}
                  >
                    کپی لینک
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
