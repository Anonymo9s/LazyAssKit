"use client"

/**
 * Appointment-less wallet topup from the patient file.
 * Manager + secretary only; method required; idempotent submit key.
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
import { Textarea } from "@/components/ui/textarea"
import { formatRialGrouped, parseRialInput } from "@/lib/parse-rial"
import { PAYMENT_METHOD_LABEL } from "@/lib/visit-types"

const TOPUP_METHODS = ["pos", "transfer", "cash"] as const
type TopupMethod = (typeof TOPUP_METHODS)[number]

function newIdempotencyKey() {
  return crypto.randomUUID()
}

function WalletTopupForm({
  patientId,
  patientName,
  onClose,
  onDone,
}: {
  patientId: string
  patientName: string
  onClose: () => void
  onDone: () => void
}) {
  const [amount, setAmount] = React.useState("")
  const [method, setMethod] = React.useState<TopupMethod>("pos")
  const [note, setNote] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [idempotencyKey, setIdempotencyKey] = React.useState(newIdempotencyKey)
  const amountRef = React.useRef<HTMLInputElement>(null)
  const submittedKey = React.useRef<string | null>(null)

  React.useEffect(() => {
    amountRef.current?.focus()
  }, [])

  async function submit() {
    const parsed = parseRialInput(amount)
    if (parsed == null) {
      toast.error("مبلغ شارژ باید عددی صحیح و بزرگ‌تر از صفر باشد")
      amountRef.current?.focus()
      return
    }
    // Double-click safe: reuse the same key until a fresh form open / success.
    const key = submittedKey.current ?? idempotencyKey
    submittedKey.current = key
    setBusy(true)
    try {
      await apiFetch(`/api/v1/patients/${patientId}/wallet/entries`, {
        method: "POST",
        body: {
          kind: "topup",
          amount: parsed,
          method,
          idempotencyKey: key,
          reason: note.trim() || null,
        },
      })
      toast.success(`شارژ ${formatRial(parsed)} ثبت شد`)
      setIdempotencyKey(newIdempotencyKey())
      submittedKey.current = null
      onClose()
      onDone()
    } catch (e) {
      toast.error((e as Error).message)
      // Keep same key on failure so a retry does not double-charge if the first
      // request actually landed.
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>شارژ کیف پول</DialogTitle>
        <DialogDescription>
          {patientName} · بدون نوبت · در صندوق روز به‌عنوان شارژ کیف پول می‌آید
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3 py-1">
        <div className="space-y-1.5">
          <Label htmlFor="wallet-topup-amount">مبلغ (ریال)</Label>
          <Input
            id="wallet-topup-amount"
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
          <span className="text-[11px] text-muted-foreground">روش پرداخت</span>
          <div className="grid grid-cols-3 gap-1.5">
            {TOPUP_METHODS.map((m) => (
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
        <div className="space-y-1.5">
          <Label htmlFor="wallet-topup-note">یادداشت (اختیاری)</Label>
          <Textarea
            id="wallet-topup-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="مثلاً واریز بیمار"
          />
        </div>
      </div>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          انصراف
        </Button>
        <Button type="button" onClick={submit} disabled={busy}>
          {busy ? "در حال ثبت…" : "ثبت شارژ"}
        </Button>
      </DialogFooter>
    </>
  )
}

export function WalletTopupDialog({
  patientId,
  patientName,
  open,
  onOpenChange,
  onDone,
}: {
  patientId: string
  patientName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        {open ? (
          <WalletTopupForm
            key={patientId}
            patientId={patientId}
            patientName={patientName}
            onClose={() => onOpenChange(false)}
            onDone={onDone}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
