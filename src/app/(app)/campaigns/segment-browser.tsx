"use client"

// مرور بانک مخاطبان — جنسیت، بازهٔ سنی، و شبکهٔ مناطق (v1.50 + Phase 1).
//
// Phase 0: خالی‌بودنِ انتخاب منطقه = هیچ‌کس. باید منطقه بزنند یا صریح
// «همه‌ی مناطق». جنسیت/سن انتخاب مناطق را پاک نمی‌کنند.
import * as React from "react"
import { Info } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toPersianDigits } from "@/lib/digits"

export type ZoneSummary = {
  zone: string
  count: number
  regions: { region: string; count: number }[]
  moreRegions: number
}
export type Facet = { gender: string; ageBand: string; count: number }

const GENDER_LABEL: Record<string, string> = { female: "زنان", male: "مردان" }

const fa = (n: number) => toPersianDigits(new Intl.NumberFormat("en-US").format(n))

function ZoneCard({
  zone,
  selected,
  onToggle,
  disabled,
}: {
  zone: ZoneSummary
  selected: boolean
  onToggle: () => void
  disabled?: boolean
}) {
  const [open, setOpen] = React.useState(false)

  return (
    <div
      className={[
        "relative flex items-start justify-between gap-2 rounded-2xl border p-3 text-right transition",
        disabled ? "opacity-50" : "",
        selected ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/40",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        className="min-w-0 flex-1 text-right disabled:cursor-not-allowed"
      >
        <div className="truncate text-sm font-medium">{zone.zone}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{fa(zone.count)} مخاطب</div>
      </button>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`محله‌های ${zone.zone}`}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
            className="shrink-0 rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Info className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-72 p-3"
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
        >
          <div className="mb-2 text-xs font-medium">محله‌های {zone.zone}</div>
          {zone.regions.length === 0 ? (
            <p className="text-xs text-muted-foreground">محله‌ای ثبت نشده.</p>
          ) : (
            <ul className="grid max-h-56 grid-cols-2 gap-x-3 gap-y-1 overflow-y-auto text-xs">
              {zone.regions.map((r) => (
                <li key={r.region} className="flex justify-between gap-2">
                  <span className="truncate">{r.region}</span>
                  <span className="shrink-0 text-muted-foreground">{fa(r.count)}</span>
                </li>
              ))}
            </ul>
          )}
          {zone.moreRegions > 0 && (
            <p className="mt-2 border-t pt-2 text-[11px] text-muted-foreground">
              و {fa(zone.moreRegions)} عنوان پراکندهٔ دیگر — پرتکرارها بالا آمده‌اند.
            </p>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

export function SegmentBrowser({
  facets,
  zones,
  gender,
  ageBand,
  selectedZones,
  allZones,
  onGender,
  onAgeBand,
  onZones,
  onAllZones,
  loading,
}: {
  facets: Facet[]
  zones: ZoneSummary[]
  gender: string | null
  ageBand: string | null
  selectedZones: string[]
  allZones: boolean
  onGender: (value: string | null) => void
  onAgeBand: (value: string | null) => void
  onZones: (value: string[]) => void
  onAllZones: (value: boolean) => void
  loading: boolean
}) {
  const genders = [...new Set(facets.map((f) => f.gender))]
  const bands = [...new Set(facets.filter((f) => !gender || f.gender === gender).map((f) => f.ageBand))]

  const toggleZone = (zone: string) => {
    if (allZones) onAllZones(false)
    onZones(selectedZones.includes(zone) ? selectedZones.filter((z) => z !== zone) : [...selectedZones, zone])
  }

  const audienceReady = allZones || selectedZones.length > 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">جنسیت</span>
        {genders.map((g) => (
          <Chip key={g} active={gender === g} onClick={() => onGender(gender === g ? null : g)}>
            {GENDER_LABEL[g] ?? g}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">سن</span>
        {bands.map((b) => (
          <Chip key={b} active={ageBand === b} onClick={() => onAgeBand(ageBand === b ? null : b)}>
            {toPersianDigits(b)}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip
          active={allZones}
          onClick={() => {
            if (allZones) {
              onAllZones(false)
            } else {
              onAllZones(true)
              onZones([])
            }
          }}
        >
          همه‌ی مناطق
        </Chip>
        {!audienceReady && (
          <span className="text-[11px] text-destructive">منطقه را انتخاب کنید یا «همه‌ی مناطق» را بزنید</span>
        )}
      </div>

      {loading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">در حال خواندن مناطق…</p>
      ) : zones.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">برای این صافی مخاطبی نیست.</p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {zones.map((z) => (
              <ZoneCard
                key={z.zone}
                zone={z}
                selected={!allZones && selectedZones.includes(z.zone)}
                disabled={allZones}
                onToggle={() => toggleZone(z.zone)}
              />
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              className="text-primary hover:underline disabled:text-muted-foreground"
              disabled={allZones}
              onClick={() => {
                onAllZones(false)
                onZones(selectedZones.length === zones.length ? [] : zones.map((z) => z.zone))
              }}
            >
              {selectedZones.length === zones.length ? "هیچ‌کدام" : "انتخاب همهٔ کارت‌ها"}
            </button>
            <span className="text-muted-foreground">
              {allZones
                ? "همه‌ی مناطق (صریح)"
                : selectedZones.length === 0
                  ? "هنوز منطقه‌ای انتخاب نشده — مخاطب صفر"
                  : `${fa(selectedZones.length)} منطقه انتخاب‌شده`}
            </span>
          </div>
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
        "rounded-full border px-3 py-1 text-xs transition",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card hover:border-primary/40",
      ].join(" ")}
    >
      {children}
    </button>
  )
}
