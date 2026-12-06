"use client"

/**
 * Inline services list: line tabs → flat categories → services.
 * Manager-only same-line DnD + «انتقال به…» + undo toast.
 * No nesting, no cross-line drag (line change stays in the service edit dialog).
 */
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { toPersianDigits } from "@/lib/digits"
import { categoriesForLine, reorderSiblingSortOrders, type CategoryNode } from "@/lib/service-categories"
import { cn } from "@/lib/utils"

export type CategoryRow = CategoryNode & { createdAt?: string; updatedAt?: string }

type PricingModel = "per_unit" | "per_area" | "per_session" | "fixed"

export type OrganizerService = {
  id: string
  lineId: string
  name: string
  category: string | null
  categoryId: string | null
  pricingModel: PricingModel
  defaultPrice: number
  durationMin: number | null
  touchUpDays: number | null
  repeatDays: number | null
  active: boolean
  lineActive: boolean
}

type Line = { id: string; name: string; active: boolean }
type RecipeLine = { itemId: string; qty: number; name: string; unit: string }

const PRICING_LABELS: Record<PricingModel, string> = {
  per_unit: "واحدی",
  per_area: "بر اساس متراژ",
  per_session: "جلسه‌ای",
  fixed: "ثابت",
}

const LONG_PRESS_MS = 420
const MOVE_CANCEL_PX = 10
const SERVICE_MIME = "application/x-vishnu-service"
const CATEGORY_MIME = "application/x-vishnu-category"

type DragKind = "service" | "category"
type DropTarget =
  | { type: "category"; id: string; lineId: string }
  | { type: "uncategorized"; lineId: string }
  | { type: "reorder"; lineId: string; index: number }

type Props = {
  canManage: boolean
  lines: Line[]
  lineFilter: string
  services: OrganizerService[]
  categories: CategoryRow[]
  recipes: Record<string, RecipeLine[]>
  selectedId: string | null
  onSelectService: (service: OrganizerService | null) => void
  onEditService: (service: OrganizerService) => void
  onCategoriesChange: (next: CategoryRow[]) => void
  onServicesChange: (next: OrganizerService[]) => void
  onReload: () => void
}

export function ServicesOrganizer({
  canManage,
  lines,
  lineFilter,
  services,
  categories,
  recipes,
  selectedId,
  onSelectService,
  onEditService,
  onCategoriesChange,
  onServicesChange,
  onReload,
}: Props) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [dropTarget, setDropTarget] = React.useState<DropTarget | null>(null)
  const [dragging, setDragging] = React.useState<{ kind: DragKind; id: string; lineId: string } | null>(
    null,
  )
  const [creatingForLine, setCreatingForLine] = React.useState<string | null>(null)
  const [newName, setNewName] = React.useState("")
  const [renamingId, setRenamingId] = React.useState<string | null>(null)
  const [renameValue, setRenameValue] = React.useState("")
  const touchRef = React.useRef<{
    kind: DragKind
    id: string
    lineId: string
    timer: ReturnType<typeof setTimeout> | null
    startX: number
    startY: number
    active: boolean
  } | null>(null)

  const lineBlocks = React.useMemo(() => {
    const activeLines = lines.filter((l) => l.active || services.some((s) => s.lineId === l.id))
    const filtered =
      lineFilter === "all" ? activeLines : activeLines.filter((l) => l.id === lineFilter)
    return filtered.map((line) => ({
      line,
      services: services.filter((s) => s.lineId === line.id),
      categories: categoriesForLine(categories, line.id) as CategoryRow[],
    }))
  }, [lines, lineFilter, services, categories])

  const clearDrag = React.useCallback(() => {
    setDragging(null)
    setDropTarget(null)
    if (touchRef.current?.timer) clearTimeout(touchRef.current.timer)
    touchRef.current = null
  }, [])

  React.useEffect(() => {
    if (!dragging) return
    const onEnd = () => clearDrag()
    window.addEventListener("dragend", onEnd)
    return () => window.removeEventListener("dragend", onEnd)
  }, [dragging, clearDrag])

  function showUndo(message: string, undo: () => void) {
    toast.success(message, {
      action: {
        label: "بازگردانی",
        onClick: () => {
          undo()
          toast.message("تغییر بازگردانده شد")
        },
      },
      duration: 6000,
    })
  }

  async function assignService(serviceId: string, categoryId: string | null) {
    const service = services.find((s) => s.id === serviceId)
    if (!service) return
    if (categoryId) {
      const cat = categories.find((c) => c.id === categoryId)
      if (!cat) return toast.error("دسته پیدا نشد")
      if (cat.lineId && cat.lineId !== service.lineId) {
        return toast.error("جابه‌جایی بین لاین‌ها از اینجا ممکن نیست")
      }
    }
    const snapshot = services
    const catName = categoryId ? (categories.find((c) => c.id === categoryId)?.name ?? null) : null
    onServicesChange(
      services.map((s) => (s.id === serviceId ? { ...s, categoryId, category: catName } : s)),
    )
    showUndo(categoryId ? "خدمت به دسته منتقل شد" : "دستهٔ خدمت برداشته شد", () =>
      onServicesChange(snapshot),
    )
    try {
      await apiFetch(`/api/v1/services/${serviceId}`, {
        method: "PATCH",
        body: { categoryId },
      })
    } catch (err) {
      onServicesChange(snapshot)
      toast.error((err as Error).message)
    }
  }

  async function reorderCategory(categoryId: string, lineId: string, toIndex: number) {
    const snapshot = categories
    const patches = reorderSiblingSortOrders(categories, null, categoryId, toIndex, lineId)
    if (patches.length === 0) return
    const patchMap = new Map(patches.map((p) => [p.id, p.sortOrder]))
    onCategoriesChange(
      categories.map((c) => {
        const so = patchMap.get(c.id)
        return so === undefined ? c : { ...c, sortOrder: so }
      }),
    )
    showUndo("ترتیب دسته عوض شد", () => onCategoriesChange(snapshot))
    try {
      await Promise.all(
        patches.map((p) =>
          apiFetch(`/api/v1/service-categories/${p.id}`, {
            method: "PATCH",
            body: { sortOrder: p.sortOrder },
          }),
        ),
      )
    } catch (err) {
      onCategoriesChange(snapshot)
      toast.error((err as Error).message)
    }
  }

  async function createCategory(lineId: string) {
    const name = newName.trim()
    if (!name) return toast.error("نام دسته را بنویسید")
    try {
      const row = await apiFetch<CategoryRow>("/api/v1/service-categories", {
        method: "POST",
        body: { name, lineId },
      })
      onCategoriesChange([...categories, { ...row, lineId: row.lineId ?? lineId, parentId: null }])
      setNewName("")
      setCreatingForLine(null)
      showUndo("دسته ساخته شد", () => {
        onCategoriesChange(categories)
        void apiFetch(`/api/v1/service-categories/${row.id}`, { method: "DELETE" }).catch(() =>
          onReload(),
        )
      })
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function saveRename(id: string) {
    const name = renameValue.trim()
    if (!name) return toast.error("نام نمی‌تواند خالی باشد")
    const current = categories.find((c) => c.id === id)
    if (!current || current.name === name) {
      setRenamingId(null)
      return
    }
    const snapshot = categories
    const snapServices = services
    onCategoriesChange(categories.map((c) => (c.id === id ? { ...c, name } : c)))
    onServicesChange(services.map((s) => (s.categoryId === id ? { ...s, category: name } : s)))
    setRenamingId(null)
    showUndo("نام دسته به‌روز شد", () => {
      onCategoriesChange(snapshot)
      onServicesChange(snapServices)
    })
    try {
      await apiFetch(`/api/v1/service-categories/${id}`, { method: "PATCH", body: { name } })
    } catch (err) {
      onCategoriesChange(snapshot)
      onServicesChange(snapServices)
      toast.error((err as Error).message)
    }
  }

  async function removeCategory(id: string) {
    const row = categories.find((c) => c.id === id)
    if (!row) return
    if (services.some((s) => s.categoryId === id)) {
      return toast.error("خدمت‌هایی در این دسته هستند — اول جابه‌جایشان کنید")
    }
    if (!window.confirm(`حذف دسته «${row.name}»؟`)) return
    const snapshot = categories
    onCategoriesChange(categories.filter((c) => c.id !== id))
    showUndo("دسته حذف شد", () => {
      onCategoriesChange(snapshot)
      onReload()
    })
    try {
      await apiFetch(`/api/v1/service-categories/${id}`, { method: "DELETE" })
    } catch (err) {
      onCategoriesChange(snapshot)
      toast.error((err as Error).message)
    }
  }

  function resolveDrop(
    target: DropTarget | null,
    payload: { kind: DragKind; id: string; lineId: string } | null = dragging,
  ) {
    if (!payload || !target) {
      clearDrag()
      return
    }
    const { kind, id, lineId } = payload
    clearDrag()
    if (target.lineId !== lineId) {
      toast.error("جابه‌جایی بین لاین‌ها از اینجا ممکن نیست")
      return
    }
    if (kind === "service") {
      if (target.type === "category") void assignService(id, target.id)
      else if (target.type === "uncategorized") void assignService(id, null)
      return
    }
    if (kind === "category" && target.type === "reorder") {
      void reorderCategory(id, target.lineId, target.index)
    }
  }

  function onHtmlDragStart(kind: DragKind, id: string, lineId: string, e: React.DragEvent) {
    if (!canManage) return
    e.dataTransfer.setData(kind === "service" ? SERVICE_MIME : CATEGORY_MIME, id)
    e.dataTransfer.setData("text/plain", `${kind}:${id}:${lineId}`)
    e.dataTransfer.effectAllowed = "move"
    setDragging({ kind, id, lineId })
  }

  function payloadFromDataTransfer(
    dt: DataTransfer,
  ): { kind: DragKind; id: string; lineId: string } | null {
    const plain = dt.getData("text/plain")
    const parts = plain.split(":")
    if ((parts[0] === "service" || parts[0] === "category") && parts[1] && parts[2]) {
      return { kind: parts[0], id: parts[1], lineId: parts[2] }
    }
    return dragging
  }

  function onHtmlDrop(e: React.DragEvent, target: DropTarget) {
    e.preventDefault()
    e.stopPropagation()
    resolveDrop(target, payloadFromDataTransfer(e.dataTransfer) ?? dragging)
  }

  function hitTestDrop(clientX: number, clientY: number): DropTarget | null {
    const el = document.elementFromPoint(clientX, clientY)
    const node = el?.closest("[data-drop]") as HTMLElement | null
    if (!node?.dataset.drop) return null
    const raw = node.dataset.drop
    if (raw.startsWith("uncategorized:")) {
      return { type: "uncategorized", lineId: raw.slice("uncategorized:".length) }
    }
    if (raw.startsWith("category:")) {
      const [, id, lineId] = raw.split(":")
      if (!id || !lineId) return null
      return { type: "category", id, lineId }
    }
    if (raw.startsWith("reorder:")) {
      const [, lineId, index] = raw.split(":")
      if (!lineId) return null
      return { type: "reorder", lineId, index: Number(index ?? 0) }
    }
    return null
  }

  function autoScroll(clientY: number) {
    const box = scrollRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    const edge = 48
    if (clientY < rect.top + edge) box.scrollTop -= 14
    else if (clientY > rect.bottom - edge) box.scrollTop += 14
  }

  function beginTouchDrag(kind: DragKind, id: string, lineId: string, e: React.PointerEvent) {
    if (!canManage || e.pointerType === "mouse") return
    const timer = setTimeout(() => {
      if (!touchRef.current) return
      touchRef.current.active = true
      setDragging({ kind, id, lineId })
      try {
        ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }, LONG_PRESS_MS)
    touchRef.current = {
      kind,
      id,
      lineId,
      timer,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    }
  }

  function onTouchMove(e: React.PointerEvent) {
    const t = touchRef.current
    if (!t) return
    if (!t.active) {
      if (Math.hypot(e.clientX - t.startX, e.clientY - t.startY) > MOVE_CANCEL_PX) {
        if (t.timer) clearTimeout(t.timer)
        touchRef.current = null
      }
      return
    }
    e.preventDefault()
    autoScroll(e.clientY)
    setDropTarget(hitTestDrop(e.clientX, e.clientY))
  }

  function onTouchEnd(e: React.PointerEvent) {
    const t = touchRef.current
    if (!t) return
    if (t.timer) clearTimeout(t.timer)
    if (t.active) {
      resolveDrop(hitTestDrop(e.clientX, e.clientY), {
        kind: t.kind,
        id: t.id,
        lineId: t.lineId,
      })
    } else {
      touchRef.current = null
    }
  }

  function isDrop(t: DropTarget) {
    if (!dropTarget) return false
    if (t.type === "category" && dropTarget.type === "category") return dropTarget.id === t.id
    if (t.type === "uncategorized" && dropTarget.type === "uncategorized") {
      return dropTarget.lineId === t.lineId
    }
    if (t.type === "reorder" && dropTarget.type === "reorder") {
      return dropTarget.lineId === t.lineId && dropTarget.index === t.index
    }
    return false
  }

  function MoveMenu({
    options,
    onPick,
    label,
  }: {
    label: string
    options: { id: string | null; label: string }[]
    onPick: (id: string | null) => void
  }) {
    const [open, setOpen] = React.useState(false)
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="rounded-[9px] px-[8px] py-[6px] text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:min-h-[44px]"
            aria-label={label}
          >
            انتقال به…
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="max-h-64 w-56 overflow-y-auto p-1">
          {options.map((o) => (
            <button
              key={o.id ?? "none"}
              type="button"
              className="flex w-full rounded-md px-2 py-2 text-start text-[12.5px] hover:bg-muted"
              onClick={() => {
                setOpen(false)
                onPick(o.id)
              }}
            >
              {o.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    )
  }

  function ReorderGap({ lineId, index }: { lineId: string; index: number }) {
    if (!canManage) return null
    const target: DropTarget = { type: "reorder", lineId, index }
    return (
      <div
        data-drop={`reorder:${lineId}:${index}`}
        onDragOver={(e) => {
          if (!dragging || dragging.kind !== "category" || dragging.lineId !== lineId) return
          e.preventDefault()
          setDropTarget(target)
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => onHtmlDrop(e, target)}
        className={cn(
          "mx-[18px] h-[6px] rounded-full transition-colors",
          isDrop(target) ? "bg-primary" : "bg-transparent",
        )}
        aria-hidden
      />
    )
  }

  function ServiceRow({ service, lineName }: { service: OrganizerService; lineName: string }) {
    const recipe = recipes[service.id]
    const on = selectedId === service.id
    const lineCats = categoriesForLine(categories, service.lineId)
    return (
      <div
        data-service-row={service.id}
        draggable={canManage}
        onDragStart={(e) => onHtmlDragStart("service", service.id, service.lineId, e)}
        onDragEnd={clearDrag}
        onPointerDown={(e) => beginTouchDrag("service", service.id, service.lineId, e)}
        onPointerMove={onTouchMove}
        onPointerUp={onTouchEnd}
        onPointerCancel={clearDrag}
        className={cn(
          "flex w-full items-center gap-[12px] border-b px-[18px] py-[14px] transition-colors last:border-b-0 max-md:flex-col max-md:items-stretch max-md:gap-[10px]",
          on ? "border-s-2 border-s-primary bg-primary/[0.07]" : "hover:bg-surface-hover",
          service.active && service.lineActive ? "" : "opacity-60",
          canManage && "cursor-grab active:cursor-grabbing",
          dragging?.kind === "service" && dragging.id === service.id && "opacity-40",
        )}
      >
        <button
          type="button"
          aria-pressed={on}
          onClick={() => onSelectService(on ? null : service)}
          className="flex min-w-0 flex-1 items-center gap-[12px] text-start max-md:flex-wrap max-md:gap-x-[14px] max-md:gap-y-[8px]"
        >
          <div className="min-w-0 flex-1 max-md:basis-full">
            <div className="flex items-center gap-[7px]">
              <span className="truncate text-[13px] font-medium max-md:whitespace-normal max-md:text-wrap">
                {service.name}
              </span>
              {(!service.active || !service.lineActive) && (
                <span className="flex-none rounded-full bg-muted px-[8px] py-[2px] text-[10px] font-medium text-muted-foreground">
                  {service.active ? "لاین بایگانی" : "بایگانی"}
                </span>
              )}
            </div>
            <div className="mt-[4px] truncate text-[10.5px] text-muted-foreground">
              {lineName} · {PRICING_LABELS[service.pricingModel]}
              {service.category ? ` · ${service.category}` : ""}
            </div>
          </div>
          <div className="w-[82px] flex-none text-[12px] text-secondary-foreground max-md:w-auto">
            {service.durationMin
              ? `${toPersianDigits(String(service.durationMin))} دقیقه`
              : "بدون مدت"}
          </div>
          <div className="w-[98px] flex-none text-[12px] text-secondary-foreground max-md:w-auto">
            {formatRial(service.defaultPrice)}
          </div>
          <div className="w-[131px] flex-none max-md:w-auto">
            {recipe === undefined ? (
              <span className="text-[11px] text-muted-foreground">…</span>
            ) : recipe.length === 0 ? (
              <span className="text-[11px] text-muted-foreground">بدون نسخه</span>
            ) : (
              <span className="inline-block rounded-full bg-primary/15 px-[10px] py-[4px] text-[10.5px] font-medium text-accent-foreground">
                {toPersianDigits(String(recipe.length))} قلم
              </span>
            )}
          </div>
        </button>
        {canManage && (
          <div className="flex flex-none items-center gap-1 max-md:w-full">
            <MoveMenu
              label={`انتقال ${service.name}`}
              options={[
                { id: null, label: "بدون دسته" },
                ...lineCats.map((c) => ({ id: c.id, label: c.name })),
              ]}
              onPick={(id) => void assignService(service.id, id)}
            />
            <button
              type="button"
              aria-label={`ویرایش ${service.name}`}
              onClick={() => onEditService(service)}
              className="w-[52px] flex-none rounded-[9px] py-[6px] text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:min-h-[44px] max-md:flex-1 max-md:border max-md:text-[12.5px]"
            >
              ویرایش
            </button>
          </div>
        )}
        {!canManage && <div className="w-[52px] flex-none max-md:hidden" />}
      </div>
    )
  }

  const showLineHeaders = lineFilter === "all" && lineBlocks.length > 1

  return (
    <section className="min-w-0 flex-1 overflow-hidden rounded-2xl border bg-card">
      <div className="flex gap-[12px] border-b px-[18px] py-[13px] text-[11px] text-muted-foreground max-md:hidden">
        <div className="min-w-0 flex-1">نام خدمت</div>
        <div className="w-[82px] flex-none">مدت</div>
        <div className="w-[98px] flex-none">قیمت (ریال)</div>
        <div className="w-[131px] flex-none">نسخهٔ مصرف</div>
        <div className="w-[52px] flex-none" />
      </div>

      {canManage && (
        <div className="border-b bg-muted/20 px-[18px] py-2 text-[11px] text-muted-foreground">
          خدمت را روی دستهٔ همان لاین بکشید. دسته‌ها تخت‌اند (بدون زیردسته). روی موبایل نگه‌دارید تا
          بکشید.
        </div>
      )}

      <div ref={scrollRef} className="max-h-[min(70vh,720px)] overflow-y-auto">
        {services.length === 0 && categories.length === 0 ? (
          <p className="px-[18px] py-12 text-center text-[12px] text-muted-foreground">
            خدمتی ثبت نشده است
          </p>
        ) : (
          lineBlocks.map(({ line, services: lineServices, categories: lineCats }) => {
            const uncategorized = lineServices.filter((s) => !s.categoryId)
            if (
              showLineHeaders &&
              lineServices.length === 0 &&
              lineCats.length === 0
            ) {
              return null
            }
            return (
              <div key={line.id} className="border-b last:border-b-0">
                {showLineHeaders && (
                  <div className="sticky top-0 z-[1] border-b bg-card/95 px-[18px] py-[10px] backdrop-blur">
                    <div className="text-[13px] font-medium">{line.name}</div>
                    <div className="text-[10.5px] text-muted-foreground">
                      {toPersianDigits(
                        String(lineServices.filter((s) => s.active && s.lineActive).length),
                      )}{" "}
                      خدمت فعال
                    </div>
                  </div>
                )}

                {canManage && (
                  <div className="flex flex-wrap items-center gap-2 border-b px-[18px] py-2">
                    {creatingForLine === line.id ? (
                      <form
                        className="flex w-full max-w-md items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void createCategory(line.id)
                        }}
                      >
                        <Input
                          placeholder="نام دسته"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                          className="h-8"
                          autoFocus
                        />
                        <Button type="submit" size="sm">
                          افزودن
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setCreatingForLine(null)}
                        >
                          انصراف
                        </Button>
                      </form>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-[34px] rounded-[10px] text-[12.5px]"
                        onClick={() => {
                          setCreatingForLine(line.id)
                          setNewName("")
                        }}
                      >
                        دستهٔ جدید
                      </Button>
                    )}
                  </div>
                )}

                <ReorderGap lineId={line.id} index={0} />
                {lineCats.map((cat, i) => {
                  const here = lineServices.filter((s) => s.categoryId === cat.id)
                  const empty = here.length === 0
                  const dropCat: DropTarget = { type: "category", id: cat.id, lineId: line.id }
                  return (
                    <React.Fragment key={cat.id}>
                      {i > 0 && <ReorderGap lineId={line.id} index={i} />}
                      <div
                        data-drop={`category:${cat.id}:${line.id}`}
                        draggable={canManage}
                        onDragStart={(e) => onHtmlDragStart("category", cat.id, line.id, e)}
                        onDragEnd={clearDrag}
                        onDragOver={(e) => {
                          if (!dragging || dragging.lineId !== line.id) return
                          e.preventDefault()
                          setDropTarget(dropCat)
                        }}
                        onDragLeave={() => setDropTarget(null)}
                        onDrop={(e) => onHtmlDrop(e, dropCat)}
                        onPointerDown={(e) => beginTouchDrag("category", cat.id, line.id, e)}
                        onPointerMove={onTouchMove}
                        onPointerUp={onTouchEnd}
                        onPointerCancel={clearDrag}
                        className={cn(
                          "flex items-center gap-2 border-b border-border bg-surface-sunken px-[18px] py-[10px]",
                          isDrop(dropCat) && "ring-2 ring-inset ring-primary",
                          dragging?.kind === "category" && dragging.id === cat.id && "opacity-40",
                          canManage && "cursor-grab active:cursor-grabbing",
                        )}
                      >
                        {renamingId === cat.id ? (
                          <form
                            className="flex min-w-0 flex-1 items-center gap-2"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void saveRename(cat.id)
                            }}
                          >
                            <Input
                              aria-label="نام دسته"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="h-8"
                              autoFocus
                            />
                            <Button type="submit" size="sm" variant="outline">
                              ذخیره
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setRenamingId(null)}
                            >
                              انصراف
                            </Button>
                          </form>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <div className="text-[12.5px] font-medium">{cat.name}</div>
                              <div className="text-[10.5px] text-muted-foreground">
                                {toPersianDigits(String(here.length))} خدمت
                              </div>
                            </div>
                            {canManage && (
                              <div className="flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  className="rounded-[9px] px-[8px] py-[6px] text-[11.5px] text-muted-foreground hover:bg-card hover:text-foreground max-md:min-h-[44px]"
                                  onClick={() => {
                                    setRenamingId(cat.id)
                                    setRenameValue(cat.name)
                                  }}
                                >
                                  تغییر نام
                                </button>
                                {empty && (
                                  <button
                                    type="button"
                                    className="rounded-[9px] px-[8px] py-[6px] text-[11.5px] text-destructive hover:bg-card max-md:min-h-[44px]"
                                    onClick={() => void removeCategory(cat.id)}
                                  >
                                    حذف
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      {here.map((s) => (
                        <ServiceRow key={s.id} service={s} lineName={line.name} />
                      ))}
                    </React.Fragment>
                  )
                })}
                {lineCats.length > 0 && (
                  <ReorderGap lineId={line.id} index={lineCats.length} />
                )}

                <div
                  data-drop={`uncategorized:${line.id}`}
                  onDragOver={(e) => {
                    if (!dragging || dragging.lineId !== line.id) return
                    e.preventDefault()
                    setDropTarget({ type: "uncategorized", lineId: line.id })
                  }}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => onHtmlDrop(e, { type: "uncategorized", lineId: line.id })}
                  className={cn(
                    "border-b bg-muted/20 px-[18px] py-[8px] text-[11.5px] font-medium text-muted-foreground",
                    isDrop({ type: "uncategorized", lineId: line.id }) &&
                      "ring-2 ring-inset ring-primary",
                  )}
                >
                  بدون دسته
                </div>
                {uncategorized.length === 0 ? (
                  <p className="px-[18px] py-3 text-[11px] text-muted-foreground">
                    خدمت بدون دسته در این لاین نیست
                  </p>
                ) : (
                  uncategorized.map((s) => (
                    <ServiceRow key={s.id} service={s} lineName={line.name} />
                  ))
                )}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
