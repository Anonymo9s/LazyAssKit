"use client"

// «معرفی به منشی» — راهِ نقشِ `line` وقتی مراجع خدمتِ لاینِ دیگری می‌خواهد.
//
// نوبتِ **قطعی** برای لاینِ دیگر بسته است (`403` در `POST /appointments`)، چون
// تقویمِ ارائه‌دهندهٔ آن لاین را اشغال می‌کند. کاری که تکنسین واقعاً می‌داند
// همین سه چیز است: مراجع کیست، شماره‌اش چند است، و چه می‌خواهد — و بس.
// خروجی یک سرنخ است که در صفِ «تماس‌های بازاریابی»ِ صفحهٔ «پیگیری» منشی
// می‌نشیند؛ موجودیت تازه‌ای ساخته نشد.
//
// فرمِ `LeadIntakeDialog`ِ بازاریابی عمداً بازاستفاده نشد: آن کمپین و منبع و
// حالتِ گروهی دارد که تکنسین هیچ‌کدام را نمی‌داند. سرور هم همین را می‌گوید —
// برای نقشِ `line` جز همین فیلدها را نمی‌پذیرد.
import * as React from "react"
import { toast } from "sonner"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type Line = { id: string; name: string }

/** «نمی‌دانم کدام لاین» گزینهٔ معتبری است — منشی خودش تشخیص می‌دهد */
const UNKNOWN_LINE = "unknown"

export function ReferralDialog() {
  const [open, setOpen] = React.useState(false)
  const [lines, setLines] = React.useState<Line[]>([])
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [lineId, setLineId] = React.useState(UNKNOWN_LINE)
  const [note, setNote] = React.useState("")
  const [pending, setPending] = React.useState(false)

  React.useEffect(() => {
    if (!open || lines.length) return
    apiFetch<Line[]>("/api/v1/lines")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
  }, [open, lines.length])

  function reset() {
    setName("")
    setPhone("")
    setLineId(UNKNOWN_LINE)
    setNote("")
  }

  async function submit() {
    if (!name.trim()) return toast.error("نام مراجع را بنویسید")
    if (!phone.trim()) return toast.error("شماره تماس را بنویسید")
    setPending(true)
    try {
      await apiFetch("/api/v1/leads", {
        method: "POST",
        body: {
          name: name.trim(),
          phone: phone.trim(),
          lineId: lineId === UNKNOWN_LINE ? null : lineId,
          note: note.trim() || null,
        },
      })
      toast.success("برای پیگیری منشی ثبت شد")
      setOpen(false)
      reset()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        if (!v) reset()
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">معرفی به منشی</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>معرفی برای پیگیری</DialogTitle>
        </DialogHeader>
        <p className="text-[12px] text-muted-foreground">
          برای لاین دیگر خودتان نوبت قطعی نگذارید. نام و شماره را این‌جا ثبت کنید تا در
          صفحهٔ «پیگیری» منشی بنشیند و خودش وقت بدهد.
        </p>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rf-name">نام مراجع</Label>
            <Input id="rf-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rf-phone">شماره تماس</Label>
            <Input id="rf-phone" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rf-line">برای کدام لاین</Label>
            <Select value={lineId} onValueChange={setLineId}>
              <SelectTrigger id="rf-line" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNKNOWN_LINE}>نمی‌دانم — منشی تشخیص بدهد</SelectItem>
                {lines.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rf-note">توضیح برای منشی</Label>
            <Textarea
              id="rf-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثلاً: برای لیزر وقت می‌خواهد، صبح‌ها در دسترس است"
            />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={pending}>
            {pending ? "در حال ثبت…" : "ثبت برای پیگیری"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
