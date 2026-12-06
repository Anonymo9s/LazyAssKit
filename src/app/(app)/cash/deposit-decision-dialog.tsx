"use client"

/**
 * ص2: manager decides refund/retain/partial_refund for a no-show deposit.
 * Keyboard: focus lands on reason; primary action is explicit.
 */
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { formatRial } from "@/components/money"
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
import { displayDepositAmount } from "@/lib/deposit-display"
import { formatRialGrouped, parseRialInput } from "@/lib/parse-rial"
import type { VisitRow } from "@/lib/visit-types"

type Outcome = "refund" | "retain" | "partial_refund"

function DepositDecisionForm({
  row,
  onClose,
  onDone,
}: {
  row: VisitRow
  onClose: () => void
  onDone: () => void
}) {
  const held = displayDepositAmount(row)
  const [outcome, setOutcome] = React.useState<Outcome>("refund")
  const [reason, setReason] = React.useState("")
  const [partialAmount, setPartialAmount] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const reasonRef = React.useRef<HTMLTextAreaElement>(null)
  const partialRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    reasonRef.current?.focus()
  }, [])

  async function submit() {
    const trimmed = reason.trim()
    if (!trimmed) {
      toast.error("دلیل تصمیم بیعانه الزامی است")
      reasonRef.current?.focus()
      return
    }
    let amount: number | undefined
    if (outcome === "partial_refund") {
      const parsed = parseRialInput(partialAmount)
      if (parsed == null || parsed >= held) {
        toast.error("مبلغ عودت جزئی باید بین صفر و مبلغ بیعانه باشد")
        partialRef.current?.focus()
        return
      }
      amount = parsed
    }
    setBusy(true)
    try {
      await apiFetch(`/api/v1/appointments/${row.id}/deposit-decision`, {
        method: "POST",
        body: { outcome, reason: trimmed, ...(amount != null ? { amount } : {}) },
      })
      toast.success(
        outcome === "refund"
          ? "بیعانه مسترد شد"
          : outcome === "retain"
            ? "بیعانه نگه داشته شد"
            : "عودت جزئی ثبت شد",
      )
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
        <DialogTitle>تصمیم بیعانهٔ غیبت</DialogTitle>
        <DialogDescription>
          {row.patient?.name ?? "مراجع"} · {formatRial(held)}
          {" — "}
          بیعانه تا تصمیم شما قفل می‌ماند؛ عودت از کیف پول/صندوق ثبت می‌شود.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3 py-1">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="نتیجه تصمیم">
          {(
            [
              ["refund", "عودت کامل"],
              ["partial_refund", "عودت جزئی"],
              ["retain", "نگه‌داری"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={outcome === value}
              onClick={() => setOutcome(value)}
              className={`h-11 rounded-xl border text-[12px] transition-colors ${
                outcome === value
                  ? "border-primary bg-primary/7 font-medium"
                  : "hover:bg-surface-hover"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {outcome === "partial_refund" && (
          <div className="space-y-1.5">
            <Label htmlFor="deposit-partial-amount">مبلغ عودت (ریال)</Label>
            <Input
              id="deposit-partial-amount"
              ref={partialRef}
              dir="ltr"
              inputMode="numeric"
              value={partialAmount}
              onChange={(e) => setPartialAmount(e.target.value)}
              onBlur={() => {
                const parsed = parseRialInput(partialAmount)
                if (parsed != null) setPartialAmount(formatRialGrouped(parsed))
              }}
              placeholder={`کمتر از ${formatRialGrouped(held)} ریال`}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="deposit-decision-reason">دلیل</Label>
          <textarea
            id="deposit-decision-reason"
            ref={reasonRef}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full resize-none rounded-xl border bg-muted px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="چرا عودت یا نگه‌داری؟"
          />
        </div>
      </div>

      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          انصراف
        </Button>
        <Button type="button" onClick={submit} disabled={busy}>
          {busy ? "در حال ثبت…" : "ثبت تصمیم"}
        </Button>
      </DialogFooter>
    </>
  )
}

export function DepositDecisionDialog({
  row,
  open,
  onOpenChange,
  onDone,
}: {
  row: VisitRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        {row ? (
          <DepositDecisionForm
            key={row.id}
            row={row}
            onClose={() => onOpenChange(false)}
            onDone={onDone}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
