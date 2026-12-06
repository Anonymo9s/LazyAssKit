"use client"

// ورود مخاطبان به بانک (فاز ۶) — رابطِ `POST /marketing-contacts/import`.
//
// فایل `CSV` همین‌جا در مرورگر خوانده می‌شود و فقط شش ستونِ مجاز فرستاده
// می‌شوند؛ سرور با `strict()` هر ستونِ دیگری (کد ملی، کارت، …) را رد می‌کند و
// این‌جا هم عمداً خوانده نمی‌شود. ارسال دسته‌های هزارتایی است و سرور تکراری‌ها را
// کنار می‌گذارد، پس فرستادنِ دوبارهٔ همان فایل بی‌ضرر است.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { parseCsv, toContactRows } from "@/lib/contact-import"
import { toPersianDigits } from "@/lib/digits"

const BATCH = 1000
export function ImportPanel() {
  const [busy, setBusy] = React.useState(false)
  const [progress, setProgress] = React.useState<{ done: number; total: number; inserted: number } | null>(null)

  async function onFile(file: File) {
    const { rows, skipped, missing } = toContactRows(parseCsv(await file.text()))
    if (missing.length) return toast.error(`ستون‌های لازم در سطر اول نیست: ${missing.join("، ")}`)
    if (!rows.length) return toast.error("ردیف معتبری در فایل نیست")
    setBusy(true)
    let inserted = 0
    try {
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH)
        const r = await apiFetch<{ received: number; inserted: number }>("/api/v1/marketing-contacts/import", {
          method: "POST",
          body: { rows: batch },
        })
        inserted += r.inserted
        setProgress({ done: i + batch.length, total: rows.length, inserted })
      }
      toast.success(
        `${toPersianDigits(String(inserted))} مخاطب تازه اضافه شد` +
          (skipped ? ` · ${toPersianDigits(String(skipped))} ردیف ناقص کنار گذاشته شد` : ""),
      )
    } catch (e) {
      // دسته‌های قبلی نشسته‌اند؛ فرستادنِ دوبارهٔ همان فایل فقط باقی را می‌نویسد
      toast.error(`${(e as Error).message} — دوباره بفرستید؛ ردیف‌های واردشده تکرار نمی‌شوند`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-3 rounded-2xl border bg-card p-4 text-sm">
      <p>
        فایل <span dir="ltr">CSV</span> با سطر اولِ نام ستون‌ها. ستون‌های لازم:{" "}
        <span dir="ltr" className="font-mono text-xs">
          mobile, gender, ageBand, zone
        </span>
        ؛ اختیاری:{" "}
        <span dir="ltr" className="font-mono text-xs">
          fullName, region
        </span>
        . جنسیت <span dir="ltr">male/female</span> یا «مرد/زن».
      </p>
      <p className="text-xs text-muted-foreground">
        ستون دیگری (کد ملی، کارت، نشانی، …) خوانده و فرستاده نمی‌شود. شمارهٔ تکراری دوباره اضافه نمی‌شود.
      </p>
      <label className="inline-flex">
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ""
            if (f) void onFile(f)
          }}
        />
        <Button asChild disabled={busy}>
          <span>{busy ? "در حال ورود…" : "انتخاب فایل و ورود"}</span>
        </Button>
      </label>
      {progress && (
        <p role="status" className="text-xs text-muted-foreground">
          {toPersianDigits(String(progress.done))} از {toPersianDigits(String(progress.total))} ردیف فرستاده شد ·{" "}
          {toPersianDigits(String(progress.inserted))} مخاطب تازه
        </p>
      )}
    </div>
  )
}
