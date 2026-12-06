"use client"

// ویرایش یا حذفِ یک ردیفِ صندوق — مدیر: همهٔ فیلدها + حذف؛ منشی (پرچم): فقط مبلغ.
// `PATCH/DELETE /api/v1/payments/:id`
import * as React from "react"

import { formatRial } from "@/components/money"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { fromIsoDateOnly, tehranIsoDate, toIsoDateOnly } from "@/lib/date"
import { toLatinDigits } from "@/lib/digits"
import {
  PAYMENT_ENTRY_METHODS,
  PAYMENT_METHOD_LABEL,
  isDeferredMethod,
  type PaymentMethodKey,
  type VisitPayment,
} from "@/lib/visit-types"

type Method = PaymentMethodKey
export type PaymentPatch = {
  amount?: number
  method?: Method
  cashDay?: string
  dueDate?: string | null
  reference?: string | null
}
export function PaymentEditDialog({
  payment: p,
  pkg,
  busy,
  onClose,
  onSave,
  onDelete,
  allowDelete = true,
  allowCashDay = true,
}: {
  payment: Pick<VisitPayment, "kind" | "method" | "amount" | "createdAt"> & Partial<Pick<VisitPayment, "dueDate" | "reference">>
  /** دریافتیِ دوره: بدون سررسید/شماره چک، و استرداد نه مبلغ می‌پذیرد نه حذف (سرور ۴۰۹) */
  pkg?: boolean
  busy: boolean
  onClose: () => void
  onSave: (patch: PaymentPatch) => Promise<boolean>
  onDelete: () => Promise<boolean>
  /** Secretary amount-edit: hide delete */
  allowDelete?: boolean
  /** Secretary amount-edit: hide cash-day picker */
  allowCashDay?: boolean
}) {
  const day0 = tehranIsoDate(new Date(p.createdAt))
  const [amount, setAmount] = React.useState(String(p.amount))
  const [method, setMethod] = React.useState<Method | null>(p.method)
  // Historical cash rows keep «نقدی» visible so the manager can switch away; new picks exclude it.
  const METHODS: Method[] =
    p.method === "cash" ? ["cash", ...PAYMENT_ENTRY_METHODS] : [...PAYMENT_ENTRY_METHODS]
  const [day, setDay] = React.useState(day0)
  const [due, setDue] = React.useState<Date | null>(p.dueDate ? fromIsoDateOnly(p.dueDate) : null)
  const [reference, setReference] = React.useState(p.reference ?? "")
  const [error, setError] = React.useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const value = Number(toLatinDigits(amount))
  const hasMethod = p.kind !== "discount"
  const deferred = !pkg && hasMethod && isDeferredMethod(method)
  const lockedRefund = !!pkg && p.kind === "refund"
  /** Secretary mode: amount only (no method / day / deferred fields). */
  const amountOnly = !allowDelete && !allowCashDay
  const dayChanged = allowCashDay && day !== day0
  const changed = amountOnly
    ? value !== p.amount
    : value !== p.amount || method !== p.method || dayChanged
  const valid =
    (lockedRefund || (Number.isInteger(value) && value > 0)) &&
    (amountOnly || !deferred || due !== null) &&
    (!pkg || changed)
  const run = async (fn: () => Promise<boolean>) => {
    setError(null)
    try {
      if (await fn()) onClose()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const title = p.kind === "discount" ? "تخفیف مدیر" : p.kind === "refund" ? "استرداد" : "پرداخت"

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {amountOnly ? "ویرایش مبلغ" : "ویرایش ردیف صندوق"} · {title}
          </DialogTitle>
          <DialogDescription>
            {amountOnly
              ? "فقط مبلغ ردیف پرداخت امروزِ باز قابل ویرایش است. حذف و تغییر روش فقط با حساب مدیر انجام می‌شود."
              : "هر چه را تغییر دهید در دفتر صندوق همان روز اعمال می‌شود. برای انتقال به روز دیگر، «تاریخ واقعی پرداخت» را عوض کنید."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {!lockedRefund && (
            <div className="space-y-1.5">
              <Label htmlFor="pe-amount">مبلغ (ریال)</Label>
              <Input id="pe-amount" dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
          )}
          {!amountOnly && hasMethod && (
            <div className="space-y-1.5">
              <span className="text-sm font-medium">روش پرداخت</span>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="روش پرداخت">
                {METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={method === m}
                    onClick={() => setMethod(m)}
                    className={`h-10 rounded-lg border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      method === m ? "border-primary bg-primary/7 font-medium" : "hover:bg-surface-hover"
                    }`}
                  >
                    {PAYMENT_METHOD_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!amountOnly && deferred && (
            <div className="flex flex-col gap-3 rounded-lg border border-dashed p-3">
              <div className="space-y-1.5">
                <Label htmlFor="pe-due">سررسید {method === "cheque" ? "چک" : "نسیه"}</Label>
                <JalaliDatePicker id="pe-due" value={due} onChange={setDue} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pe-ref">
                  {method === "cheque" ? "شماره چک" : "توضیح"}{" "}
                  <span className="text-[11px] text-muted-foreground">(اختیاری)</span>
                </Label>
                <Input id="pe-ref" dir="ltr" className="text-right" value={reference} onChange={(e) => setReference(e.target.value)} />
              </div>
            </div>
          )}
          {allowCashDay && (
            <div className="space-y-1.5">
              <Label htmlFor="pe-day">تاریخ واقعی پرداخت</Label>
              <JalaliDatePicker id="pe-day" value={fromIsoDateOnly(day)} onChange={(d) => d && setDay(toIsoDateOnly(d))} />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-status-canceled-fg">
              {error}
            </p>
          )}
        </div>
        {confirmDelete && allowDelete ? (
          <DialogFooter className="items-center">
            <span className="me-auto text-sm text-status-canceled-fg">این ردیف ({formatRial(p.amount)}) حذف شود؟</span>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmDelete(false)}>
              نه، برگرد
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => run(onDelete)}
            >
              بله، حذف شود
            </Button>
          </DialogFooter>
        ) : (
          <DialogFooter>
            {allowDelete && !lockedRefund && (
              <Button type="button" variant="destructive" disabled={busy} className="sm:me-auto" onClick={() => setConfirmDelete(true)}>
                حذف ردیف
              </Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              انصراف
            </Button>
            <Button
              type="button"
              disabled={busy || !valid}
              onClick={() =>
                run(() =>
                  onSave(
                    amountOnly
                      ? { amount: value }
                      : pkg
                        ? {
                            ...(!lockedRefund && value !== p.amount ? { amount: value } : {}),
                            ...(hasMethod && method && method !== p.method ? { method } : {}),
                            ...(dayChanged ? { cashDay: day } : {}),
                          }
                        : {
                            amount: value,
                            ...(hasMethod && method ? { method } : {}),
                            ...(deferred ? { dueDate: due ? toIsoDateOnly(due) : null, reference: reference.trim() || null } : {}),
                            ...(dayChanged ? { cashDay: day } : {}),
                          },
                  ),
                )
              }
            >
              {busy ? "در حال ذخیره…" : "ذخیره"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
