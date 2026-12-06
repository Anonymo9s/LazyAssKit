"use client"

/**
 * Unified service picker (v2.06): Persian-aware search, recent + most-used,
 * category tree filter, keyboard + mobile-friendly. Use everywhere a service
 * is chosen (except visit’s package/confirm flow, which wraps the same helpers).
 */
import * as React from "react"
import { ChevronDown, Search } from "lucide-react"

import { formatRial } from "@/components/money"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toPersianDigits } from "@/lib/digits"
import {
  buildCategoryTree,
  categorySubtreeIds,
  type CategoryNode,
  type CategoryTreeNode,
} from "@/lib/service-categories"
import {
  filterServicesByCategory,
  filterServicesByQuery,
  rankServicesForPicker,
  readRecentServiceIds,
  rememberRecentService,
  type RankableService,
} from "@/lib/service-picker-rank"
import { cn } from "@/lib/utils"

export type PickerServiceOption = RankableService & {
  lineId?: string
  defaultPrice?: number
  active?: boolean
  lineActive?: boolean
  disabled?: boolean
  disabledLabel?: string
}

type Props = {
  id?: string
  services: PickerServiceOption[]
  categories?: CategoryNode[]
  value: string
  onValueChange: (id: string) => void
  placeholder?: string
  disabled?: boolean
  /** Restrict to one line when set */
  lineId?: string | null
  className?: string
  /** Show price under each row */
  showPrice?: boolean
  emptyLabel?: string
}

function useMediaMobile() {
  const [mobile, setMobile] = React.useState(false)
  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)")
    const apply = () => setMobile(mq.matches)
    apply()
    mq.addEventListener("change", apply)
    return () => mq.removeEventListener("change", apply)
  }, [])
  return mobile
}

function CategoryTreeButtons({
  nodes,
  depth,
  selected,
  onSelect,
}: {
  nodes: CategoryTreeNode[]
  depth: number
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  return (
    <>
      {nodes.map((n) => (
        <React.Fragment key={n.id}>
          <button
            type="button"
            onClick={() => onSelect(selected === n.id ? null : n.id)}
            className={cn(
              "w-full rounded-md px-2 py-1.5 text-start text-[12px] transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected === n.id && "bg-accent font-medium",
            )}
            style={{ paddingInlineStart: 8 + depth * 12 }}
          >
            {n.name}
          </button>
          {n.children.length > 0 && (
            <CategoryTreeButtons nodes={n.children} depth={depth + 1} selected={selected} onSelect={onSelect} />
          )}
        </React.Fragment>
      ))}
    </>
  )
}

export function ServicePickerPanel({
  services,
  categories = [],
  value,
  onPick,
  lineId,
  showPrice,
  emptyLabel = "خدمتی پیدا نشد",
  autoFocusSearch = true,
}: {
  services: PickerServiceOption[]
  categories?: CategoryNode[]
  value: string
  onPick: (id: string) => void
  lineId?: string | null
  showPrice?: boolean
  emptyLabel?: string
  autoFocusSearch?: boolean
}) {
  const [query, setQuery] = React.useState("")
  const [categoryId, setCategoryId] = React.useState<string | null>(null)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const listRef = React.useRef<HTMLDivElement>(null)
  const recent = React.useMemo(() => readRecentServiceIds(), [])

  const scoped = React.useMemo(() => {
    let list = services
    if (lineId) list = list.filter((s) => s.lineId === lineId)
    return list
  }, [services, lineId])

  const subtree = React.useMemo(
    () => (categoryId ? categorySubtreeIds(categories, categoryId) : null),
    [categories, categoryId],
  )

  const ranked = React.useMemo(() => {
    const filtered = filterServicesByCategory(
      filterServicesByQuery(scoped, query),
      categoryId,
      subtree,
    )
    return rankServicesForPicker(filtered, recent)
  }, [scoped, query, categoryId, subtree, recent])

  const highlight = ranked.length === 0 ? 0 : Math.min(activeIndex, ranked.length - 1)

  const tree = React.useMemo(() => {
    const scoped = lineId
      ? categories.filter((c) => c.lineId === lineId || c.lineId === null)
      : categories
    return buildCategoryTree(scoped)
  }, [categories, lineId])

  function pick(id: string) {
    rememberRecentService(id)
    onPick(id)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (ranked.length === 0) return
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIndex((i) => Math.min(Math.min(i, ranked.length - 1) + 1, ranked.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIndex((i) => Math.max(Math.min(i, ranked.length - 1) - 1, 0))
    } else if (e.key === "Enter") {
      e.preventDefault()
      const row = ranked[highlight]
      if (row && !row.disabled) pick(row.id)
    }
  }

  React.useEffect(() => {
    const el = listRef.current?.querySelector(`[data-picker-index="${highlight}"]`)
    if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest" })
  }, [highlight])

  return (
    <div className="flex min-h-0 flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="relative">
        <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus={autoFocusSearch}
          aria-label="جست‌وجوی خدمت"
          placeholder="جست‌وجو… (نام، دسته، PRP)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          className="ps-9"
        />
      </div>

      {tree.length > 0 && (
        <div
          role="group"
          aria-label="فیلتر دسته"
          className="max-h-28 overflow-y-auto rounded-md border bg-muted/30 py-1"
        >
          <button
            type="button"
            onClick={() => {
              setCategoryId(null)
              setActiveIndex(0)
            }}
            className={cn(
              "w-full rounded-md px-2 py-1.5 text-start text-[12px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              categoryId === null && "bg-accent font-medium",
            )}
          >
            همهٔ دسته‌ها
          </button>
          <CategoryTreeButtons
            nodes={tree}
            depth={0}
            selected={categoryId}
            onSelect={(id) => {
              setCategoryId(id)
              setActiveIndex(0)
            }}
          />
        </div>
      )}

      <div
        ref={listRef}
        role="listbox"
        aria-label="فهرست خدمت"
        className="flex max-h-[min(50vh,320px)] flex-col gap-1 overflow-y-auto"
      >
        {ranked.length === 0 && <p className="px-1 py-2 text-[12px] text-muted-foreground">{emptyLabel}</p>}
        {ranked.map((s, index) => {
          const recentHit = recent.includes(s.id)
          const disabled = Boolean(s.disabled || (s.active === false) || (s.lineActive === false))
          return (
            <button
              key={s.id}
              type="button"
              role="option"
              data-picker-index={index}
              aria-selected={s.id === value || index === highlight}
              disabled={disabled && s.id !== value}
              onClick={() => !disabled && pick(s.id)}
              className={cn(
                "flex w-full flex-col items-stretch gap-0.5 rounded-[10px] border px-3 py-2 text-start text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                (s.id === value || index === highlight) && "border-primary bg-accent",
                disabled && "opacity-50",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 font-medium">{s.name}</span>
                {recentHit && (
                  <span className="flex-none text-[10px] text-muted-foreground">اخیر</span>
                )}
                {!recentHit && (s.usageCount ?? 0) > 0 && index < 5 && (
                  <span className="flex-none text-[10px] text-muted-foreground">
                    پرکاربرد · {toPersianDigits(String(s.usageCount))}
                  </span>
                )}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {s.disabledLabel
                  ? s.disabledLabel
                  : [s.category, showPrice && s.defaultPrice != null ? formatRial(s.defaultPrice) : null]
                      .filter(Boolean)
                      .join(" · ") || "—"}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ServicePickerField({
  id,
  services,
  categories = [],
  value,
  onValueChange,
  placeholder = "انتخاب خدمت",
  disabled,
  lineId,
  className,
  showPrice,
  emptyLabel,
}: Props) {
  const mobile = useMediaMobile()
  const [open, setOpen] = React.useState(false)
  const selected = services.find((s) => s.id === value)

  function pick(serviceId: string) {
    onValueChange(serviceId)
    setOpen(false)
  }

  const trigger = (
    <Button
      id={id}
      type="button"
      variant="outline"
      disabled={disabled}
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={mobile ? () => setOpen(true) : undefined}
      className={cn("h-9 w-full justify-between font-normal", className)}
    >
      <span className={cn("truncate", !selected && "text-muted-foreground")}>
        {selected?.name ?? placeholder}
      </span>
      <ChevronDown className="size-4 opacity-50" />
    </Button>
  )

  const panel = (
    <ServicePickerPanel
      services={services}
      categories={categories}
      value={value}
      onPick={pick}
      lineId={lineId}
      showPrice={showPrice}
      emptyLabel={emptyLabel}
    />
  )

  if (mobile) {
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent aria-describedby={undefined} className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>انتخاب خدمت</DialogTitle>
            </DialogHeader>
            {panel}
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-[min(100vw-2rem,22rem)] p-3">
        {panel}
      </PopoverContent>
    </Popover>
  )
}
