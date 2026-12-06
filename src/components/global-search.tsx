"use client"

// جست‌وجوی سراسری (v1.78) — از هر صفحه، با `Ctrl+K` یا دکمهٔ بالای منو:
// بیمار (نام، کد پرونده، شماره) و بخش‌های سامانه با هم. بیشتر کارها با «پیدا
// کردن این آدم» شروع می‌شود؛ تا پیش از این باید اول به پذیرش یا فهرست بیماران
// می‌رفتند. همان `GET /patients?q=` و همان `usePatientSearch` پیکرهای قبلی —
// هیچ مسیر یا دسترسی تازه‌ای نیست؛ نقشِ بی‌دسترسی همان `403` قبلی را می‌گیرد.
import * as React from "react"
import Link from "next/link"
import { Search, type LucideIcon } from "lucide-react"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { matchesNavigationQuery } from "@/lib/app-guide"
import { toPersianDigits } from "@/lib/digits"
import { usePatientSearch } from "@/lib/use-patient-search"

export type SearchLink = { href: string; label: string; icon: LucideIcon }

const PAGE = 6

export function GlobalSearch({ links, className }: { links: readonly SearchLink[]; className?: string }) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const { rows, total, searching, error, hasMore, loadMore } = usePatientSearch(query, PAGE)

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setQuery("")
        setOpen(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const q = query.trim()
  const sections = q ? links.filter((l) => matchesNavigationQuery(l.label, q)).slice(0, 5) : []
  const close = () => setOpen(false)

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setQuery("")
          setOpen(true)
        }}
        className={className}
        aria-label="جست‌وجوی بیمار یا بخش"
      >
        <Search className="size-4 flex-none" strokeWidth={1.6} />
        <span className="min-w-0 flex-1 truncate text-start">جست‌وجوی بیمار یا بخش…</span>
        <kbd dir="ltr" className="hidden rounded-md border px-1.5 text-[10px] text-muted-foreground md:inline">Ctrl K</kbd>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-3 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>جست‌وجو</DialogTitle>
            <DialogDescription>نام، کد پرونده یا شمارهٔ بیمار؛ یا نام یک بخش</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="مثلاً: ۰۹۱۲… یا صندوق"
            aria-label="عبارت جست‌وجو"
            className="max-md:min-h-[44px] max-md:text-[16px]"
          />

          {sections.length > 0 && (
            <section className="space-y-1">
              <h2 className="text-[11px] font-medium text-muted-foreground">بخش‌ها</h2>
              <ul className="flex flex-wrap gap-1.5">
                {sections.map(({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={close}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-[10px] border px-3 text-[12.5px] transition-colors hover:bg-muted"
                    >
                      <Icon className="size-4" strokeWidth={1.5} />
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-1">
            <h2 className="text-[11px] font-medium text-muted-foreground">
              بیماران
              {q && !searching && !error && ` · ${toPersianDigits(String(total))}`}
            </h2>
            {!q ? (
              <p className="py-3 text-[12px] text-muted-foreground">برای دیدن پرونده، نام یا شماره را بنویسید.</p>
            ) : error ? (
              <p role="alert" className="py-3 text-[12px] text-destructive">
                جست‌وجو انجام نشد: {error}
              </p>
            ) : searching ? (
              <p role="status" className="py-3 text-[12px] text-muted-foreground">در حال جست‌وجو…</p>
            ) : rows.length === 0 ? (
              <p className="py-3 text-[12px] text-muted-foreground">بیماری با این مشخصات پیدا نشد.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {rows.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/patients/${p.id}`}
                      onClick={close}
                      className="flex min-h-[44px] items-center gap-3 rounded-[10px] px-3 transition-colors hover:bg-muted"
                    >
                      <span className="flex size-8 flex-none items-center justify-center rounded-full bg-accent text-[12px] font-medium text-accent-foreground">
                        {p.name.slice(0, 1)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{p.name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          <span dir="ltr">{p.code}</span>
                          {p.phone && (
                            <>
                              {" · "}
                              <span dir="ltr">{toPersianDigits(p.phone)}</span>
                            </>
                          )}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
                {hasMore && (
                  <li>
                    <button
                      type="button"
                      onClick={loadMore}
                      className="min-h-[38px] w-full rounded-[10px] text-[12px] text-muted-foreground hover:bg-muted"
                    >
                      نتایج بیشتر
                    </button>
                  </li>
                )}
              </ul>
            )}
          </section>
        </DialogContent>
      </Dialog>
    </>
  )
}
