"use client"

// دیالوگ «لغو نوبت» (تصمیم مالک ۲۰۲۶-۰۸-۱۱): لغو بدون دلیل ثبت نمی‌شود.
//
// دلیل هم وضعیت نهایی را تعیین می‌کند: «غیبت بی‌اطلاع» یعنی `no_show`، بقیه
// `canceled`. متن آزادِ «دیگر» داخل همان ستون `cancel_reason` می‌نشیند.
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { AppointmentStatus } from "@/lib/appointment"

const OTHER = "other"

const REASONS = [
  { key: "patient", label: "کنسلی مراجع", status: "canceled" },
  { key: "no_show", label: "غیبت بی‌اطلاع", status: "no_show" },
  { key: "clinic", label: "کنسلی کلینیک", status: "canceled" },
  { key: OTHER, label: "دیگر", status: "canceled" },
] as const satisfies readonly { key: string; label: string; status: AppointmentStatus }[]

export function CancelDialog({
  patientName,
  time,
  busy,
  onClose,
  onConfirm,
  allowNoShow = true,
  depositAmount = 0,
}: {
  /** ویزیتِ داخل‌رفته غیبت نمی‌شود (`in_visit` فقط به `done` یا `canceled` می‌رود) */
  allowNoShow?: boolean
  patientName: string
  time: string
  busy: boolean
  onClose: () => void
  onConfirm: (input: { status: AppointmentStatus; cancelReason: string }) => void
  /** Open deposit — copy explains cancel vs no-show fate */
  depositAmount?: number
}) {
  const [key, setKey] = React.useState("")
  const [note, setNote] = React.useState("")
  const reasons = allowNoShow ? REASONS : REASONS.filter((r) => r.status !== "no_show")
  const picked = reasons.find((r) => r.key === key) ?? null
  const reason = picked?.key === OTHER ? note.trim() : (picked?.label ?? "")
  const hasDeposit = depositAmount > 0

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>لغو نوبت</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <p className="text-[12.5px] text-muted-foreground">
            {patientName} · ساعت {time}
          </p>

          {hasDeposit && (
            <p className="rounded-lg bg-muted px-3 py-2 text-[11.5px] leading-5 text-muted-foreground">
              {picked?.status === "no_show"
                ? "غیبت بی‌اطلاع: بیعانه برای تصمیم مدیر در صندوق می‌ماند (عودت، عودت جزئی، یا نگه‌داری)."
                : "با لغو، قفل بیعانه برداشته می‌شود و اعتبار در کیف پول می‌ماند — پول خودکار به کارت/نقد عودت نمی‌شود."}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cancel-reason">دلیل</Label>
            <Select value={key} onValueChange={setKey}>
              <SelectTrigger id="cancel-reason" className="w-full">
                <SelectValue placeholder="انتخاب کنید" />
              </SelectTrigger>
              <SelectContent>
                {reasons.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {picked?.key === OTHER && (
            <div className="space-y-1.5">
              <Label htmlFor="cancel-note">دلیل را بنویسید</Label>
              <Input
                id="cancel-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
                autoFocus
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            بازگشت
          </Button>
          <Button
            variant="outline"
            disabled={busy || !picked || !reason}
            onClick={() => picked && onConfirm({ status: picked.status, cancelReason: reason })}
            className="text-status-canceled-fg"
          >
            ثبت لغو
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
