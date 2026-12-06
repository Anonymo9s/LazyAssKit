"use client"

// انتخاب‌گر خدمت در ویزیت: لاین، سپس خدمت؛ یا مستقیم از دوره‌های مراجع.
// خدمتِ پولی که در دورهٔ باز هست، پیش از ثبت یک بار پرسیده می‌شود —
// هیچ کسری از دوره بی‌صدا انجام نمی‌شود.
// فهرست خدمت از همان موتور فارسی/رتبه‌بندی انتخاب‌گر یکپارچه استفاده می‌کند.
import { LINE_VISIT_SERVICE_NAME } from "@/lib/line-visit"
import * as React from "react"

import { ServicePickerPanel } from "@/components/service-picker-field"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { toPersianDigits } from "@/lib/digits"
import type { CategoryNode } from "@/lib/service-categories"
import { cn } from "@/lib/utils"

export type PickerService = {
  id: string
  name: string
  lineId: string
  defaultPrice: number
  active: boolean
  lineActive: boolean
  category?: string | null
  categoryId?: string | null
  usageCount?: number
}

export type OpenPackage = {
  id: string
  packageName: string
  items: { serviceId: string; serviceName: string; remaining: number }[]
}

export type PickChoice = { serviceId: string; patientPackageId?: string }

type Step =
  | { kind: "lines" }
  | { kind: "line"; lineId: string }
  | { kind: "packages" }
  | { kind: "confirm"; serviceId: string }

const tile =
  "flex min-h-[56px] flex-col items-start justify-center gap-[2px] rounded-[12px] border px-[14px] py-[10px] text-start text-[13px] transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border"

/** نخستین دورهٔ بازی که برای این خدمت جلسهٔ مانده دارد */
function packageOf(packages: OpenPackage[], serviceId: string) {
  return packages.find((p) => p.items.some((i) => i.serviceId === serviceId && i.remaining > 0)) ?? null
}

export function ServicePicker({
  open,
  onOpenChange,
  confirmServiceId,
  ...body
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** اگر باشد، دیالوگ مستقیم با پرسشِ «از دوره کم شود؟» باز می‌شود */
  confirmServiceId: string | null
  lines: { id: string; name: string }[]
  services: PickerService[]
  categories?: CategoryNode[]
  defaultLineId: string | null
  packages: OpenPackage[]
  /** بارگذاری دوره شکست خورده — کسر از دوره قفل می‌شود تا با «خالی» اشتباه نشود */
  packagesError?: string | null
  /** T-19: نوبت مراجع خود لاین — قیمت کاتالوگ در فهرست گمراه‌کننده است */
  ownLineClient?: boolean
  /** `true` یعنی ثبت شد و دیالوگ بسته شود */
  onPick: (choice: PickChoice) => Promise<boolean>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        {/* با هر بازشدن تازه سوار می‌شود، پس مرحله به اول برمی‌گردد */}
        <PickerBody
          {...body}
          initial={confirmServiceId ? { kind: "confirm", serviceId: confirmServiceId } : { kind: "lines" }}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function PickerBody({
  lines,
  services,
  categories = [],
  defaultLineId,
  packages,
  packagesError,
  ownLineClient = false,
  onPick,
  initial,
  onClose,
}: {
  lines: { id: string; name: string }[]
  services: PickerService[]
  categories?: CategoryNode[]
  defaultLineId: string | null
  packages: OpenPackage[]
  packagesError?: string | null
  ownLineClient?: boolean
  onPick: (choice: PickChoice) => Promise<boolean>
  initial: Step
  onClose: () => void
}) {
  const [step, setStep] = React.useState<Step>(initial)
  const [busy, setBusy] = React.useState(false)

  // خدمتِ صفرریالیِ «ویزیت مراجع لاین» را سرور خودش می‌زند؛ در فهرست فقط گیج می‌کرد
  const addable = services
    .filter((s) => s.active && s.lineActive && s.name !== LINE_VISIT_SERVICE_NAME)
    // T-19: روی مراجع خود لاین قیمت کاتالوگ را صفر نشان بده تا با صندوق نخواند
    .map((s) => (ownLineClient ? { ...s, defaultPrice: 0 } : s))
  const pickableLines = lines.filter((l) => addable.some((s) => s.lineId === l.id))
  const sessionsLeft = packages.reduce((n, p) => n + p.items.reduce((m, i) => m + i.remaining, 0), 0)

  async function pick(choice: PickChoice) {
    setBusy(true)
    try {
      if (await onPick(choice)) onClose()
    } finally {
      setBusy(false)
    }
  }

  const back = (
    <Button type="button" variant="ghost" onClick={() => setStep({ kind: "lines" })} className="self-start">
      برگشت
    </Button>
  )

  if (step.kind === "lines") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>افزودن خدمت</DialogTitle>
        </DialogHeader>
        <div role="radiogroup" aria-label="لاین خدمت" className="grid grid-cols-2 gap-2">
          {pickableLines.map((l) => {
            const mine = l.id === defaultLineId
            return (
              <button
                key={l.id}
                type="button"
                role="radio"
                aria-checked={mine}
                onClick={() => setStep({ kind: "line", lineId: l.id })}
                className={cn(tile, mine && "border-primary bg-accent")}
              >
                <span className="font-medium">{l.name}</span>
                {mine && <span className="text-[10.5px] text-muted-foreground">لاین ارائه‌دهنده</span>}
              </button>
            )
          })}
          <button
            type="button"
            role="radio"
            aria-checked={false}
            disabled={!!packagesError || packages.length === 0}
            aria-disabled={!!packagesError || packages.length === 0}
            onClick={() => setStep({ kind: "packages" })}
            className={cn(tile, "col-span-2")}
          >
            <span className="font-medium">خدمات دوره‌های مراجع</span>
            <span className="text-[10.5px] text-muted-foreground">
              {packagesError
                ? "بارگذاری دوره ناموفق بود"
                : packages.length === 0
                  ? "دورهٔ فعالی ندارد"
                  : `${toPersianDigits(String(sessionsLeft))} جلسه مانده`}
            </span>
          </button>
        </div>
      </>
    )
  }

  if (step.kind === "line") {
    const lineName = lines.find((l) => l.id === step.lineId)?.name ?? ""
    const lineServices = addable.filter((s) => s.lineId === step.lineId)
    return (
      <>
        <DialogHeader>
          <DialogTitle>{lineName}</DialogTitle>
        </DialogHeader>
        {back}
        <ServicePickerPanel
          services={lineServices.map((s) => ({
            ...s,
            // نشان «در دوره» روی برچسب دسته/قیمت؛ خودِ ردیف قابل انتخاب می‌ماند
            category: packageOf(packages, s.id)
              ? `${s.category ? `${s.category} · ` : ""}در دوره هست`
              : s.category,
          }))}
          categories={categories}
          value=""
          lineId={step.lineId}
          showPrice
          onPick={(serviceId) => {
            if (busy) return
            if (packageOf(packages, serviceId)) setStep({ kind: "confirm", serviceId })
            else void pick({ serviceId })
          }}
        />
      </>
    )
  }

  if (step.kind === "packages") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>خدمات دوره‌های مراجع</DialogTitle>
        </DialogHeader>
        {back}
        <div className="flex flex-col gap-3">
          {packages.map((p) => (
            <section key={p.id} aria-label={p.packageName} className="flex flex-col gap-2">
              <h3 className="text-[12px] font-medium text-muted-foreground">{p.packageName}</h3>
              {p.items.map((i) => (
                <button
                  key={i.serviceId}
                  type="button"
                  disabled={busy || i.remaining <= 0}
                  onClick={() => void pick({ serviceId: i.serviceId, patientPackageId: p.id })}
                  className={cn(tile, "w-full flex-row items-center justify-between gap-3")}
                >
                  <span className="min-w-0 font-medium">{i.serviceName}</span>
                  <span className="flex-none text-[11px] text-muted-foreground tabular-nums">
                    مانده {toPersianDigits(String(i.remaining))}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      </>
    )
  }

  const service = services.find((s) => s.id === step.serviceId)
  const pkg = packagesError ? null : packageOf(packages, step.serviceId)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{service?.name ?? "خدمت"}</DialogTitle>
      </DialogHeader>
      {packagesError ? (
        <p className="text-[13px] text-muted-foreground">
          دوره‌های بیمار بارگذاری نشد — تا تلاش دوباره، ثبت از دوره قفل است.
        </p>
      ) : (
        <p className="text-[13px]">این خدمت در دوره هست، از دوره کم شود؟</p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        {pkg && (
          <Button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => void pick({ serviceId: step.serviceId, patientPackageId: pkg.id })}
          >
            از دوره کم شود
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || !!packagesError}
          onClick={() => void pick({ serviceId: step.serviceId })}
        >
          {ownLineClient ? "بدون هزینه ثبت شود" : "نقدی ثبت شود"}
        </Button>
      </div>
    </>
  )
}
