"use client"

import * as React from "react"
import {
  addMonths as jAddMonths,
  addYears as jAddYears,
  differenceInCalendarMonths as jDifferenceInCalendarMonths,
  endOfMonth as jEndOfMonth,
  endOfYear as jEndOfYear,
  format as jFormat,
  getMonth as jGetMonth,
  getYear as jGetYear,
  isSameMonth as jIsSameMonth,
  isSameYear as jIsSameYear,
  newDate as jNewDate,
  setMonth as jSetMonth,
  setYear as jSetYear,
  startOfMonth as jStartOfMonth,
  startOfYear as jStartOfYear,
} from "date-fns-jalali"
import { faIR } from "date-fns-jalali/locale"
import { CalendarIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { formatJalali } from "@/lib/date"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

// react-day-picker v10 has no dedicated Jalali entry point (checked
// node_modules/react-day-picker: no "./persian" export, only locale/numerals
// props which only affect labels/digits, not calendar math). So the
// calendar-system-dependent DateLib methods are overridden with their
// date-fns-jalali equivalents, which mirror the date-fns signatures exactly.
const jalaliDateLib = {
  newDate: jNewDate,
  addMonths: jAddMonths,
  addYears: jAddYears,
  differenceInCalendarMonths: jDifferenceInCalendarMonths,
  endOfMonth: jEndOfMonth,
  endOfYear: jEndOfYear,
  format: jFormat,
  getMonth: jGetMonth,
  getYear: jGetYear,
  isSameMonth: jIsSameMonth,
  isSameYear: jIsSameYear,
  setMonth: jSetMonth,
  setYear: jSetYear,
  startOfMonth: jStartOfMonth,
  startOfYear: jStartOfYear,
}

interface JalaliDatePickerProps {
  value?: Date | null
  onChange: (date: Date | null) => void
  placeholder?: string
  disabled?: boolean
  /** برای اتصال Label بیرونی به دکمه بازکننده */
  id?: string
}

export function JalaliDatePicker({
  value,
  onChange,
  placeholder = "انتخاب تاریخ",
  disabled,
  id,
}: JalaliDatePickerProps) {
  const [open, setOpen] = React.useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn(
            "w-full justify-start font-normal",
            !value && "text-muted-foreground"
          )}
        >
          <CalendarIcon className="opacity-60" />
          {value ? formatJalali(value) : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={value ?? undefined}
          onSelect={(date) => {
            onChange(date ?? null)
            setOpen(false)
          }}
          locale={faIR}
          numerals="arabext"
          dateLib={jalaliDateLib}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  )
}
