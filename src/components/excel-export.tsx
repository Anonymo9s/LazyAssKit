"use client"

import { useEffect, useState } from "react"
import { apiFetch } from "@/components/fetcher"
import { useRouter } from "next/navigation"
import { Download } from "lucide-react"
import { useSession } from "@/components/session-context"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { EXPORT_OPTIONS, defaultExportKey, exportOptionsByGroup, type ExportKey } from "@/lib/export-options"
import { toIsoDateOnly } from "@/lib/date"

export function ExcelExport({ pathname }: { pathname: string }) {
  const router = useRouter()
  const { role } = useSession()
  const [section, setSection] = useState<ExportKey>(() => defaultExportKey(pathname))
  const [from, setFrom] = useState<Date | null>(null)
  const [to, setTo] = useState<Date | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)
  const [line, setLine] = useState("")
  const [lines, setLines] = useState<{ id: string; name: string }[]>([])
  const [excelLedger, setExcelLedger] = useState(false)
  const [continuation, setContinuation] = useState<{ signature: string; next: string; part: number } | null>(null)
  const catalogue = exportOptionsByGroup({ excelLedger })
  const visibleKeys = new Set(catalogue.flatMap((group) => group.options.map((entry) => entry.key)))
  const activeSection = visibleKeys.has(section) ? section : defaultExportKey(pathname)
  const supportsLine = ["patients", "services", "service-records"].includes(activeSection)
  const signature = JSON.stringify([activeSection, from, to, supportsLine ? line : ""])
  const pending = continuation?.signature === signature ? continuation : null
  useEffect(() => {
    if (role !== "management") return
    apiFetch<{ id: string; name: string }[]>("/api/v1/lines?all=1").then(setLines).catch(() => {})
    // Default OFF: catalogue hides cash-ledger until the tenant toggle is confirmed on.
    apiFetch<{ excelLedger?: boolean }>("/api/v1/cash/days")
      .then((days) => setExcelLedger(Boolean(days.excelLedger)))
      .catch(() => setExcelLedger(false))
  }, [role])
  if (role !== "management") return null
  // روی دستیار / به‌روزرسانی‌ها و صفحات بی‌جدول، دکمهٔ خروجی فقط شلوغی است
  const pathMatched = EXPORT_OPTIONS.some(
    (entry) => pathname === entry.path || pathname.startsWith(`${entry.path}/`),
  )
  if (!pathMatched) return null
  const option =
    catalogue.flatMap((group) => group.options).find((entry) => entry.key === activeSection) ??
    EXPORT_OPTIONS.find((entry) => entry.key === activeSection)!

  async function download(resume = false) {
    setError(""); setSuccess(false)
    if (from && to && from > to) { setError("تاریخ پایان نباید قبل از شروع باشد"); return }
    setBusy(true)
    try {
      const params = new URLSearchParams({ section: activeSection, chunk: "1" })
      const part = resume && pending ? pending.part + 1 : 1
      if (resume && pending) params.set("after", pending.next)
      if (supportsLine && line) params.set("line", line)
      if (from) params.set("from", toIsoDateOnly(from))
      if (to) params.set("to", toIsoDateOnly(to))
      const response = await fetch(`/api/v1/exports?${params}`, { cache: "no-store" })
      if (!response.ok) {
        if (response.status === 401) { router.replace("/login"); return }
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? "دریافت خروجی انجام نشد")
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url; link.download = `vishnu-${activeSection}-${part}.xlsx`
      document.body.appendChild(link); link.click(); link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      const next = response.headers.get("X-Export-Next")
      setContinuation(next ? { signature, next, part } : null)
      setSuccess(!next)
    } catch (error) { setError(error instanceof Error ? error.message : "دریافت خروجی انجام نشد") }
    finally { setBusy(false) }
  }

  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Download aria-hidden="true" className="size-4" />خروجی اکسل</Button></DialogTrigger>
    <DialogContent dir="rtl" className="sm:max-w-lg">
      <DialogHeader className="pe-8"><DialogTitle>خروجی اکسل مدیریت</DialogTitle><DialogDescription>فایل مستقل از جست‌وجو و فیلترهای صفحه تهیه می‌شود؛ بخش و بازه را همین‌جا انتخاب کنید.</DialogDescription></DialogHeader>
      <div className="space-y-2"><label htmlFor="export-section" className="text-sm font-medium">بخش</label>
        <select id="export-section" value={activeSection} disabled={busy} onChange={(event) => { setSection(event.target.value as ExportKey); setSuccess(false); setError("") }} className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring">
          {catalogue.map((group) => (
            <optgroup key={group.id} label={group.title}>
              {group.options.map((entry) => (
                <option key={entry.key} value={entry.key}>{entry.title}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <p className="text-sm text-muted-foreground">مبنای بازه: {option.date}؛ ابتدا و انتهای روز به وقت تهران.</p>
      {supportsLine && <div className="space-y-2"><label htmlFor="export-line" className="text-sm">لاین خروجی</label><select id="export-line" disabled={busy} value={line} onChange={(event) => { setLine(event.target.value); setSuccess(false) }} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">همه لاین‌ها</option>{lines.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></div>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2"><label htmlFor="export-from" className="text-sm">از تاریخ (اختیاری)</label><JalaliDatePicker id="export-from" value={from} onChange={setFrom} disabled={busy} /></div>
        <div className="space-y-2"><label htmlFor="export-to" className="text-sm">تا تاریخ (اختیاری)</label><JalaliDatePicker id="export-to" value={to} onChange={setTo} disabled={busy} /></div>
      </div>
      {(from || to) && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setFrom(null); setTo(null); setSuccess(false) }}>پاک‌کردن بازه</Button>}
      <p className="rounded-lg border bg-muted/50 p-3 text-xs leading-6">هر بخش حداکثر ۱۰٬۰۰۰ ردیف دارد؛ برای فهرست بزرگ، همه بخش‌ها را با «دریافت بخش بعدی» بگیرید. ترتیب بر اساس شناسه است. بین دریافت بخش‌ها اطلاعات را ویرایش یا وارد نکنید؛ این خروجی نسخهٔ ثابت تاریخی نیست. مبالغ ریال‌اند؛ صندوق فهرست تراکنش‌هاست، نه درآمد خالص. فایل محرمانه است و دریافت آن در حسابرسی ثبت می‌شود.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p role="status" className="text-sm">{busy ? "در حال آماده‌سازی فایل…" : !pending && success ? "فایل آماده و دریافت آن آغاز شد." : ""}</p>
      {pending && <p role="status" className="text-sm">فهرست هنوز کامل نیست؛ بخش {pending.part} دریافت شده است.</p>}
      <Button disabled={busy} onClick={() => download(false)}><Download aria-hidden="true" className="size-4" />{busy ? "در حال آماده‌سازی…" : "دریافت از ابتدا"}</Button>
      {pending && <Button disabled={busy} onClick={() => download(true)}>دریافت بخش بعدی</Button>}
    </DialogContent>
  </Dialog>
}
