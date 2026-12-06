"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { toPersianDigits } from "@/lib/digits"

export function SurveyForm({ token }: { token: string }) {
  const [clinic, setClinic] = React.useState<string | null>(null)
  const [submitted, setSubmitted] = React.useState(false)
  const [rating, setRating] = React.useState(0)
  const [comment, setComment] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    fetch(`/api/v1/survey/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error ?? "لینک نامعتبر است")
        setClinic(data.clinicName)
        setSubmitted(Boolean(data.submitted))
        if (data.rating) setRating(data.rating)
      })
      .catch((e: Error) => setError(e.message))
  }, [token])

  async function submit() {
    if (rating < 1) return toast.error("امتیاز را انتخاب کنید")
    setBusy(true)
    try {
      const r = await fetch(`/api/v1/survey/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating, comment: comment.trim() || undefined }),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.error ?? "ثبت نشد")
      setSubmitted(true)
      toast.success("نظر شما ثبت شد")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (error) {
    return <p className="text-center text-sm text-destructive">{error}</p>
  }
  if (!clinic) {
    return <p className="text-center text-sm text-muted-foreground">در حال بارگذاری…</p>
  }

  return (
    <div className="space-y-4 rounded-2xl border bg-card p-5">
      <div>
        <h1 className="text-lg font-medium">نظر شما دربارهٔ {clinic}</h1>
        <p className="mt-1 text-xs text-muted-foreground">امتیاز یک تا پنج و در صورت تمایل یک جمله</p>
      </div>
      {submitted ? (
        <p className="rounded-xl bg-muted/50 p-3 text-sm">سپاس — نظرتان ثبت شده است.</p>
      ) : (
        <>
          <div className="flex justify-center gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                className={[
                  "size-11 rounded-xl border text-sm font-medium",
                  rating === n ? "border-primary bg-primary text-primary-foreground" : "bg-background",
                ].join(" ")}
              >
                {toPersianDigits(String(n))}
              </button>
            ))}
          </div>
          <Textarea
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="توضیح اختیاری"
            maxLength={1000}
          />
          <Button className="w-full" disabled={busy} onClick={submit}>
            {busy ? "در حال ثبت…" : "ثبت نظر"}
          </Button>
        </>
      )}
    </div>
  )
}
