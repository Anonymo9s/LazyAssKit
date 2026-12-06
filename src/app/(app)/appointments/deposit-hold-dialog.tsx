"use client"

/**
 * Raise/lower deposit on an existing appointment (wallet or ص2 prepaid path).
 * Secretary may raise; manager may lower. Sends prepaidAmount as the new hold.
 */
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
import { useCan } from "@/components/session-context"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatRialGrouped, parseRialInput } from "@/lib/parse-rial"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"
import type { BookedSlot } from "./appointment-time-picker"

function DepositHoldForm({
  row,
  onClose,
  onDone,
}: {
  row: BookedSlot
  onClose: () => void
  onDone: () => void
}) {
  const isManager = useCan("management")
  const current = row.depositAmount ?? 0
  const [amount, setAmount] = React.useState(current > 0 ? formatRialGrouped(current) : "")
  const [method, setMethod] = React.useState<"pos" | "transfer">("pos")
  const [busy, setBusy] = React.useState(false)
  const amountRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    amountRef.current?.focus()
  }, [])

  async function submit() {
    if (!row.id) return
    const next = parseRialInput(amount)
    if (next == null) {
      toast.error("مبلغ بیعانه باید عددی صحیح و بزرگ‌تر از صفر باشد")
      amountRef.current?.focus()
      return
    }
    if (next < current && !isManager) {
      toast.error("کاهش بیعانه فقط با حساب مدیر ممکن است")
      return
    }
    setBusy(true)
    try {
      await apiFetch(`/api/v1/appointments/${row.id}`, {
        method: "PATCH",
        body: {
          prepaidAmount: next,
          ...(next > current ? { depositMethod: method } : {}),
        },
      })
      toast.success(next > current ? "بیعانه افزایش یافت" : "بیعانه به‌روز شد")
      onClose()
      onDone()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>بیعانهٔ نوبت</DialogTitle>
        <DialogDescription>
          {row.patientName ?? "مراجع"}
          {current > 0 ? ` · فعلی ${formatRial(current)}` : ""}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3 py-1">
        <div className="space-y-1.5">
          <Label htmlFor="deposit-hold-amount">مبلغ جدید (ریال)</Label>
          <Input
            id="deposit-hold-amount"
            ref={amountRef}
            dir="ltr"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onBlur={() => {
              const parsed = parseRialInput(amount)
              if (parsed != null) setAmount(formatRialGrouped(parsed))
            }}
            placeholder="مثلاً ۱٬۰۰۰٬۰۰۰ ریال"
          />
        </div>
        <div className="space-y-1.5" role="group" aria-label="روش پرداخت">
          <span className="text-[11px] text-muted-foreground">روش پرداخت (برای افزایش)</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(["pos", "transfer"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className={`h-9 rounded-lg border text-[11.5px] transition-colors ${
                  method === m
                    ? "border-primary bg-primary/7 font-medium"
                    : "hover:bg-surface-hover"
                }`}
              >
                {PAYMENT_METHOD_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        {!isManager && (
          <p className="text-[11px] text-muted-foreground">
            منشی فقط می‌تواند بیعانه را افزایش دهد؛ کاهش با مدیر است.
          </p>
        )}
      </div>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          انصراف
        </Button>
        <Button type="button" onClick={submit} disabled={busy}>
          {busy ? "در حال ثبت…" : "ثبت"}
        </Button>
      </DialogFooter>
    </>
  )
}

export function DepositHoldDialog({
  row,
  open,
  onOpenChange,
  onDone,
}: {
  row: BookedSlot | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        {row ? (
          <DepositHoldForm
            key={row.id ?? "deposit"}
            row={row}
            onClose={() => onOpenChange(false)}
            onDone={onDone}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
