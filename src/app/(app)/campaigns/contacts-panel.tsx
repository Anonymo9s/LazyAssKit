"use client"

// بانک مخاطب — پیش‌فرض دسته‌بندی (جنسیت/سن/منطقه)، نه ردیف‌به‌ردیف.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { ImportPanel } from "./import-panel"
import { type Facet, type ZoneSummary } from "./segment-browser"

type Row = {
  id: string
  mobile: string
  mobileMasked: string
  fullName: string | null
  gender: string
  ageBand: string
  zone: string
  region: string | null
  createdAt: string
}

const GENDER: Record<string, string> = { female: "زن", male: "مرد" }
const GENDER_LABEL: Record<string, string> = { female: "زنان", male: "مردان" }
const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))

export function ContactsPanel() {
  const [view, setView] = React.useState<"categories" | "list">("categories")
  const [facets, setFacets] = React.useState<Facet[] | null>(null)
  const [zones, setZones] = React.useState<ZoneSummary[] | null>(null)
  const [categoriesError, setCategoriesError] = React.useState<string | null>(null)
  const [categoriesRetry, setCategoriesRetry] = React.useState(0)
  const [gender, setGender] = React.useState<string | null>(null)
  const [ageBand, setAgeBand] = React.useState<string | null>(null)
  const [zone, setZone] = React.useState<string | null>(null)

  const [page, setPage] = React.useState(1)
  const [q, setQ] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [data, setData] = React.useState<{ total: number; rows: Row[]; page: number } | null>(null)
  const [listError, setListError] = React.useState<string | null>(null)
  const [listRetry, setListRetry] = React.useState(0)

  React.useEffect(() => {
    let dropped = false
    const params = new URLSearchParams()
    if (gender) params.set("gender", gender)
    if (ageBand) params.set("ageBand", ageBand)
    apiFetch<{ facets: Facet[]; zones: ZoneSummary[] }>(`/api/v1/marketing-contacts/zones?${params}`)
      .then((d) => {
        if (dropped) return
        setFacets(d.facets)
        setZones(d.zones)
        setCategoriesError(null)
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setCategoriesError(e.message)
        setFacets(null)
        setZones(null)
      })
    return () => {
      dropped = true
    }
  }, [gender, ageBand, categoriesRetry])

  React.useEffect(() => {
    if (view !== "list") return
    let dropped = false
    const params = new URLSearchParams({ page: String(page) })
    if (query) params.set("q", query)
    if (gender) params.set("gender", gender)
    if (ageBand) params.set("ageBand", ageBand)
    if (zone) params.set("zone", zone)
    apiFetch<{ total: number; rows: Row[]; page: number }>(`/api/v1/marketing-contacts?${params}`)
      .then((d) => {
        if (dropped) return
        setData(d)
        setListError(null)
      })
      .catch((e: Error) => {
        if (dropped) return
        toast.error(e.message)
        setListError(e.message)
        setData(null)
      })
    return () => {
      dropped = true
    }
  }, [view, page, query, gender, ageBand, zone, listRetry])

  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1

  const genderTotals = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const f of facets ?? []) map.set(f.gender, (map.get(f.gender) ?? 0) + f.count)
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [facets])

  const ageTotals = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const f of facets ?? []) {
      if (gender && f.gender !== gender) continue
      map.set(f.ageBand, (map.get(f.ageBand) ?? 0) + f.count)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [facets, gender])

  function openList(next?: { gender?: string | null; ageBand?: string | null; zone?: string | null }) {
    if (next?.gender !== undefined) setGender(next.gender)
    if (next?.ageBand !== undefined) setAgeBand(next.ageBand)
    if (next?.zone !== undefined) setZone(next.zone)
    setPage(1)
    setView("list")
  }

  return (
    <div className="space-y-4">
      <ImportPanel />

      <div className="flex flex-wrap gap-2">
        <Chip active={view === "categories"} onClick={() => setView("categories")}>
          دسته‌بندی‌ها
        </Chip>
        <Chip active={view === "list"} onClick={() => setView("list")}>
          فهرست مخاطب
        </Chip>
        {(gender || ageBand || zone) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setGender(null)
              setAgeBand(null)
              setZone(null)
              setView("categories")
            }}
          >
            پاک کردن صافی
          </Button>
        )}
      </div>

      {view === "categories" && (
        <div className="space-y-4">
          {categoriesError && !facets ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-[13.5px] font-medium">دسته‌ها بارگذاری نشد</p>
              <p className="max-w-md text-[12px] text-muted-foreground">{categoriesError}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setCategoriesError(null)
                  setFacets(null)
                  setZones(null)
                  setCategoriesRetry((n) => n + 1)
                }}
              >
                تلاش دوباره
              </Button>
            </div>
          ) : !facets || !zones ? (
            <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن دسته‌ها…</p>
          ) : facets.length === 0 ? (
            <p className="rounded-2xl border bg-card py-8 text-center text-xs text-muted-foreground">
              مخاطبی نیست. فایل CSV را بالا وارد کنید.
            </p>
          ) : (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-medium">جنسیت</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {genderTotals.map(([g, n]) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => {
                        setGender(g)
                        setAgeBand(null)
                        setZone(null)
                      }}
                      className={[
                        "rounded-2xl border p-4 text-start transition max-md:min-h-[64px]",
                        gender === g ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/50",
                      ].join(" ")}
                    >
                      <div className="text-[15px] font-medium">{GENDER_LABEL[g] ?? g}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{fa(n)} مخاطب</div>
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-medium">بازهٔ سنی{gender ? ` · ${GENDER_LABEL[gender] ?? gender}` : ""}</h3>
                <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {ageTotals.map(([band, n]) => (
                    <button
                      key={band}
                      type="button"
                      onClick={() => {
                        setAgeBand(band)
                        setZone(null)
                      }}
                      className={[
                        "rounded-2xl border p-3 text-start transition",
                        ageBand === band ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/50",
                      ].join(" ")}
                    >
                      <div className="text-sm font-medium">{toPersianDigits(band)}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">{fa(n)} نفر</div>
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">منطقه</h3>
                  {(gender || ageBand) && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => openList()}>
                      دیدن فهرست این صافی
                    </Button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {zones.map((z) => (
                    <button
                      key={z.zone}
                      type="button"
                      onClick={() => openList({ zone: z.zone })}
                      className="rounded-2xl border bg-card p-3 text-start transition hover:border-primary/40 hover:bg-muted/40"
                    >
                      <div className="truncate text-sm font-medium">{z.zone}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{fa(z.count)} مخاطب</div>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {view === "list" && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="نام یا موبایل"
              className="max-w-xs"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setPage(1)
                setQuery(q.trim())
              }}
            >
              جستجو
            </Button>
            {data && <span className="pb-2 text-xs text-muted-foreground">{fa(data.total)} مخاطب</span>}
            {(gender || ageBand || zone) && (
              <span className="pb-2 text-xs text-muted-foreground">
                صافی: {[gender && (GENDER_LABEL[gender] ?? gender), ageBand && toPersianDigits(ageBand), zone]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>

          {listError && !data ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-[13.5px] font-medium">فهرست مخاطب بارگذاری نشد</p>
              <p className="max-w-md text-[12px] text-muted-foreground">{listError}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setListError(null)
                  setData(null)
                  setListRetry((n) => n + 1)
                }}
              >
                تلاش دوباره
              </Button>
            </div>
          ) : !data ? (
            <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن…</p>
          ) : data.rows.length === 0 ? (
            <p className="rounded-2xl border bg-card py-8 text-center text-xs text-muted-foreground">مخاطبی در این صافی نیست.</p>
          ) : (
            <section className="overflow-hidden rounded-2xl border bg-card">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-right">
                  <tr>
                    <th className="p-2.5 font-medium">نام</th>
                    <th className="p-2.5 font-medium">موبایل</th>
                    <th className="p-2.5 font-medium">جنسیت</th>
                    <th className="p-2.5 font-medium">سن</th>
                    <th className="p-2.5 font-medium">منطقه</th>
                    <th className="p-2.5 font-medium">ورود</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="p-2.5">{r.fullName ?? "—"}</td>
                      <td className="p-2.5 font-mono" dir="ltr">
                        {r.mobileMasked}
                      </td>
                      <td className="p-2.5">{GENDER[r.gender] ?? r.gender}</td>
                      <td className="p-2.5">{toPersianDigits(r.ageBand)}</td>
                      <td className="p-2.5">
                        {r.zone}
                        {r.region ? ` · ${r.region}` : ""}
                      </td>
                      <td className="p-2.5 text-muted-foreground">{formatJalali(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {data && pages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                قبلی
              </Button>
              <span className="text-xs text-muted-foreground">
                {toPersianDigits(String(page))} / {toPersianDigits(String(pages))}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
              >
                بعدی
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-xl px-3 py-1.5 text-xs transition max-md:min-h-[44px]",
        active ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70",
      ].join(" ")}
    >
      {children}
    </button>
  )
}
