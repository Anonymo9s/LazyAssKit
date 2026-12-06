"use client"

// فرم کمپین — فقط فیلدهایی که واقعاً برای CAC/ROI و تطبیق پاسخ SMS لازم‌اند.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { tehranInstant, tehranIsoDate, tehranNow } from "@/lib/date"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

export const CHANNEL_LABEL = {
  sms: "پیامک",
  instagram: "اینستاگرام",
  signage: "تابلو و بنر",
  google: "گوگل",
  referral: "معرفی",
  other: "دیگر",
} as const

export type Channel = keyof typeof CHANNEL_LABEL

const tehranMidnightOf = (date: Date) => tehranInstant(date, "00:00")?.toISOString() ?? null

/** کمپینی که ویرایش می‌شود — همان ستون‌هایی که فرم می‌نویسد */
export type CampaignRef = {
  id: string
  name: string
  channel: Channel
  startsAt: string
  endsAt: string | null
  cost: number
  audienceSize: number | null
  note: string | null
  ctaCode?: string | null
}

/**
 * ثبت/ویرایش کمپین.
 * کمپین تازه بدون هزینه ساخته می‌شود؛ برای SMS بعد از تأیید ارسال، سرور
 * جمع هزینهٔ پیامک‌های ارسال‌شده را روی `cost` می‌نویسد. ویرایش دستی هزینه
 * فقط برای کانال‌های غیرپیامکی (یا اصلاح) مانده است.
 */
export function CampaignDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
  showTrigger = true,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: CampaignRef | null
  onSaved: () => void
  showTrigger?: boolean
}) {
  const [name, setName] = React.useState(editing?.name ?? "")
  const [cost, setCost] = React.useState(editing ? String(editing.cost || "") : "")
  const [ctaCode, setCtaCode] = React.useState(editing?.ctaCode ?? "")
  const [pending, setPending] = React.useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error("نام کمپین لازم است")
      return
    }
    setPending(true)
    const channel: Channel = editing?.channel ?? "sms"
    const body = {
      name: trimmed,
      channel,
      startsAt: editing?.startsAt ?? tehranMidnightOf(tehranNow()),
      endsAt: editing?.endsAt ?? null,
      // کمپین تازه: هزینه ۰ — SMS بعد از ارسال پر می‌شود
      cost: editing ? (cost.trim() ? Number(cost) : 0) : 0,
      audienceSize: editing?.audienceSize ?? null,
      note: editing?.note ?? null,
      ctaCode: channel === "sms" ? ctaCode.trim() || null : null,
    }
    try {
      if (editing) {
        await apiFetch(`/api/v1/campaigns/${editing.id}`, { method: "PATCH", body })
        toast.success("کمپین ویرایش شد")
      } else {
        await apiFetch("/api/v1/campaigns", { method: "POST", body })
        toast.success("کمپین ثبت شد")
        setName("")
        setCtaCode("")
      }
      onOpenChange(false)
      onSaved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {showTrigger && (
        <DialogTrigger asChild>
          <Button variant="accent" className="h-[38px] rounded-[10px] px-4 text-[13px]">
            کمپین جدید
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "ویرایش کمپین" : "کمپین جدید"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="cp-name">نام</Label>
            <Input
              id="cp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثلاً تخفیف لیزر فروردین"
              required
            />
          </div>

          {editing && (
            <div className="space-y-1.5">
              <Label htmlFor="cp-cost">هزینه (ریال)</Label>
              <Input
                id="cp-cost"
                type="number"
                dir="ltr"
                min={0}
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                placeholder="برای CAC و ROI"
              />
              <p className="text-[11.5px] text-muted-foreground">
                برای کمپین پیامکی معمولاً بعد از ارسال خودکار پر می‌شود؛ اینجا برای اصلاح دستی است.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cp-cta">کد پاسخ CTA — اختیاری</Label>
            <Input
              id="cp-cta"
              dir="ltr"
              inputMode="numeric"
              placeholder="مثلاً 7"
              value={ctaCode}
              onChange={(e) => setCtaCode(e.target.value)}
            />
            <p className="text-[11.5px] text-muted-foreground">
              اگر در متن پیام از مخاطب عدد می‌خواهی، همان عدد را اینجا بگذار تا پاسخ به این کمپین بخورد.
            </p>
          </div>

          {!editing && (
            <p className="text-[11.5px] text-muted-foreground">
              کانال پیامک · شروع {tehranIsoDate(tehranNow())} · هزینه بعد از ارسال پیامک ثبت می‌شود
            </p>
          )}

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ثبت…" : editing ? "ذخیره" : "ثبت کمپین"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
