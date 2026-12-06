"use client"

/**
 * LAZ-86: warn before saving a service amount above catalog price.
 * Amounts shown in **toman**. Requires ≥10 chars of توضیحات.
 */
import * as React from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { toPersianDigits } from "@/lib/digits"
import {
  formatTomanPersian,
  OVER_PRICE_MIN_EXPLANATION,
} from "@/lib/over-price"

export type OverPriceDialogProps = {
  open: boolean
  catalogAmount: number
  enteredAmount: number
  pending?: boolean
  initialExplanation?: string
  onCancel: () => void
  onConfirm: (explanation: string) => void
}

export function OverPriceDialog({
  open,
  catalogAmount,
  enteredAmount,
  pending,
  initialExplanation = "",
  onCancel,
  onConfirm,
}: OverPriceDialogProps) {
  // Remount the draft when the dialog opens so we do not sync via an effect.
  const draftKey = open ? `open:${initialExplanation}` : "closed"

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onCancel()
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        dir="rtl"
        showCloseButton={!pending}
        data-testid="over-price-dialog"
      >
        <OverPriceDialogBody
          key={draftKey}
          catalogAmount={catalogAmount}
          enteredAmount={enteredAmount}
          pending={pending}
          initialExplanation={initialExplanation}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  )
}

function OverPriceDialogBody({
  catalogAmount,
  enteredAmount,
  pending,
  initialExplanation = "",
  onCancel,
  onConfirm,
}: Omit<OverPriceDialogProps, "open">) {
  const [explanation, setExplanation] = React.useState(initialExplanation)
  const trimmed = explanation.trim()
  const ok = trimmed.length >= OVER_PRICE_MIN_EXPLANATION
  const catalogToman = formatTomanPersian(catalogAmount, toPersianDigits)
  const enteredToman = formatTomanPersian(enteredAmount, toPersianDigits)

  return (
    <>
      <DialogHeader>
        <DialogTitle>مبلغ بالاتر از قیمت کاتالوگ</DialogTitle>
        <DialogDescription className="text-start leading-6">
          مبلغ واردشده ({enteredToman}) از قیمت کاتالوگ این خدمت ({catalogToman}){" "}
          بیشتر است. برای ثبت، دلیل را بنویسید (حداقل{" "}
          {toPersianDigits(String(OVER_PRICE_MIN_EXPLANATION))} نویسه).
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="over-price-explanation">توضیحات</Label>
        <Textarea
          id="over-price-explanation"
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          rows={3}
          maxLength={2000}
          disabled={pending}
          placeholder="مثلاً: اشتباه تایپی نبود؛ بیمار درخواست ناحیهٔ اضافه داشت…"
          aria-invalid={!ok && trimmed.length > 0}
        />
        <p className="text-[11px] text-muted-foreground">
          {toPersianDigits(String(trimmed.length))} /{" "}
          {toPersianDigits(String(OVER_PRICE_MIN_EXPLANATION))} نویسهٔ لازم
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          انصراف
        </Button>
        <Button
          type="button"
          disabled={!ok || pending}
          onClick={() => onConfirm(trimmed)}
        >
          {pending ? "در حال ثبت…" : "تأیید و ثبت"}
        </Button>
      </DialogFooter>
    </>
  )
}
