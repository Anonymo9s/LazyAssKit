"use client"

// «پرداخت بدون نوبت» (۲۰۲۶-۱۰-۱۰، فقط مدیر): پولی که به هیچ نوبتی وصل نیست.
// سرور یک نوبتِ تمام‌شدهٔ بی‌خدمت با همین توضیح می‌سازد تا در دفترِ روز بنشیند.
import * as React from "react"
import { toast } from "sonner"

import { usePaymentRequest } from "@/components/use-payment-request"
import { JalaliDatePicker } from "@/components/jalali-date-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { fromIsoDateOnly, tehranIsoDate, toIsoDateOnly } from "@/lib/date"
import { toLatinDigits } from "@/lib/digits"
import { usePatientSearch } from "@/lib/use-patient-search"
import { PAYMENT_METHOD_LABEL, TILL_ENTRY_METHODS } from "@/lib/visit-types"

type PatientHit = { id: string; code: string; name: string }
// چک و نسیه سررسید می‌خواهند؛ این دیالوگ برای پولِ همان‌روز است. نقدی دیگر پذیرفته نیست.
const METHODS = TILL_ENTRY_METHODS

export function CustomPaymentDialog({ day, onSaved }: { day: string; onSaved: () => void }) {
  const paymentRequest = usePaymentRequest()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const { rows: hits } = usePatientSearch<PatientHit>(query)
  const [patient, setPatient] = React.useState<PatientHit | null>(null)
  const [amount, setAmount] = React.useState("")
  const [method, setMethod] = React.useState<(typeof METHODS)[number]>("pos")
  const [paidOn, setPaidOn] = React.useState(day)
  const [note, setNote] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  const value = Number(toLatinDigits(amount))
  const valid = patient && Number.isInteger(value) && value > 0 && note.trim()

  function reset() {
    setQuery("")
    setPatient(null)
    setAmount("")
    setNote("")
    setPaidOn(day)
  }

  async function submit() {
    if (!valid || !patient) return
    const today = tehranIsoDate(new Date())
    let lateReason: string | undefined
    if (paidOn < today) {
      const why = window.prompt("دلیل ثبت برای روز گذشته چیست؟")
      if (!(why ?? "").trim()) {
        toast.error("دلیل ثبت دیرهنگام الزامی است")
        return
      }
      lateReason = why!.trim()
    }
    setBusy(true)
    try {
      await paymentRequest("/api/v1/payments", {
        patientId: patient.id,
        kind: "payment",
        method,
        amount: value,
        note: note.trim(),
        cashDay: paidOn,
        ...(lateReason ? { lateReason } : {}),
      })
      toast.success("پرداخت بدون نوبت ثبت شد")
      reset()
      setOpen(false)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="no-print" onClick={() => setOpen(true)}>
        پرداخت بدون نوبت
      </Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>پرداخت بدون نوبت</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cp-patient">بیمار</Label>
              {patient ? (
                <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <span>
                    {patient.name} <span dir="ltr" className="text-muted-foreground">{patient.code}</span>
                  </span>
                  <button type="button" onClick={() => setPatient(null)} className="text-accent-foreground hover:underline">
                    تغییر
                  </button>
                </div>
              ) : (
                <>
                  <Input
                    id="cp-patient"
                    placeholder="جست‌وجوی نام یا کد بیمار"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {hits.length > 0 && (
                    <div className="max-h-44 overflow-y-auto rounded-lg border">
                      {hits.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPatient(p)}
                          className="block w-full px-3 py-2 text-start text-sm hover:bg-surface-hover"
                        >
                          {p.name} <span dir="ltr" className="text-xs text-muted-foreground">{p.code}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cp-amount">مبلغ (ریال)</Label>
              <Input id="cp-amount" dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="flex gap-2" role="group" aria-label="روش پرداخت">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={method === m}
                  onClick={() => setMethod(m)}
                  className={`h-10 flex-1 rounded-lg border text-sm ${method === m ? "border-primary bg-primary/7 font-medium" : ""}`}
                >
                  {PAYMENT_METHOD_LABEL[m]}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cp-day">تاریخ واقعی پرداخت</Label>
              <JalaliDatePicker id="cp-day" value={fromIsoDateOnly(paidOn)} onChange={(d) => d && setPaidOn(toIsoDateOnly(d))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cp-note">توضیح</Label>
              <Input id="cp-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="بابت چه؟" />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" disabled={busy || !valid} onClick={submit}>
              {busy ? "در حال ثبت…" : "ثبت پرداخت"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
