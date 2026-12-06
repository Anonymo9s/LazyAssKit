"use client"

// انتخابگر ساعت با رقم فارسی.
//
// چرا `input[type=time]` بومی کنار گذاشته شد (تصمیم مالک ۲۰۲۶-۰۸-۱۷): مرورگر
// آن را با رقم لاتین و `AM/PM` نشان می‌دهد (`03:00 P`)، که با قاعدهٔ «عدد فارسی
// به‌جز کد و تلفن» نمی‌خواند و در `RTL` هم بد می‌نشیند. دو `select` ساده همان
// کار را می‌کند، ۲۴ساعته، و روی موبایل صفحه‌کلید بومی گوشی را می‌آورد.
//
// قالب مقدار همان `HH:mm` قبلی است، پس هیچ چیزی در پایگاه داده عوض نمی‌شود.
import * as React from "react"

import { toPersianDigits } from "@/lib/digits"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"))
/** گام پانزده‌دقیقه‌ای: شیفت و نوبت این کلینیک ریزتر از این نمی‌شود */
const MINUTES = ["00", "15", "30", "45"]

const pad = (value: string) => value.padStart(2, "0")

export function TimePicker({
  id,
  value,
  onChange,
  disabled,
}: {
  id?: string
  /** `HH:mm` — همان چیزی که `input[type=time]` می‌داد */
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const [rawHour = "", rawMinute = ""] = value.split(":")
  const hour = rawHour ? pad(rawHour) : ""
  const minute = rawMinute ? pad(rawMinute) : ""
  // دقیقه‌ای که در گام پانزده‌دقیقه‌ای نیست (دادهٔ قدیمی) نباید ناپدید شود
  const minutes = React.useMemo(
    () => (minute && !MINUTES.includes(minute) ? [...MINUTES, minute].sort() : MINUTES),
    [minute],
  )

  return (
    <div className="flex items-center gap-[6px]" id={id}>
      <Select
        value={hour}
        disabled={disabled}
        onValueChange={(next) => onChange(`${next}:${minute || "00"}`)}
      >
        <SelectTrigger aria-label="ساعت" className="flex-1">
          <SelectValue placeholder="ساعت" />
        </SelectTrigger>
        <SelectContent>
          {HOURS.map((h) => (
            <SelectItem key={h} value={h}>
              {toPersianDigits(h)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-muted-foreground">:</span>
      <Select
        value={minute}
        disabled={disabled}
        onValueChange={(next) => onChange(`${hour || "00"}:${next}`)}
      >
        <SelectTrigger aria-label="دقیقه" className="flex-1">
          <SelectValue placeholder="دقیقه" />
        </SelectTrigger>
        <SelectContent>
          {minutes.map((m) => (
            <SelectItem key={m} value={m}>
              {toPersianDigits(m)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
