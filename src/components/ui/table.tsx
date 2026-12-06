"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * `stack` جدول را روی موبایل به کارت تبدیل می‌کند: هر ردیف یک بلوک، هر خانه یک
 * سطر «برچسب … مقدار». برچسب از `data-label` خودِ خانه می‌آید، پس **هیچ ستونی
 * حذف نمی‌شود** — فقط عمودی می‌شود.
 *
 * چرا لازم است: جدول پنج‌ستونهٔ تسویه در `402` پیکسل `591` پیکسل عرض می‌خواست
 * و `243` پیکسلش بی‌هیچ نشانه‌ای بیرون کادر می‌ماند. اسکرول افقی برای عددِ پول
 * جواب نمی‌دهد، چون مقایسهٔ دو ستون یعنی رفت‌وبرگشت.
 */
function Table({
  className,
  stack = false,
  ...props
}: React.ComponentProps<"table"> & { stack?: boolean }) {
  return (
    <div
      data-slot="table-container"
      className={cn("relative w-full", stack ? "md:overflow-x-auto" : "overflow-x-auto")}
    >
      <table
        data-slot="table"
        data-stack={stack ? "" : undefined}
        className={cn(
          "w-full caption-bottom text-sm",
          stack &&
            // سرستون‌ها در حالت کارت جای خود را به `data-label` می‌دهند
            "max-md:block max-md:[&_tbody]:block max-md:[&_thead]:hidden max-md:[&_tr]:block max-md:[&_tr]:border-b max-md:[&_tr]:px-[4px] max-md:[&_tr]:py-[10px] max-md:[&_td]:flex max-md:[&_td]:items-baseline max-md:[&_td]:justify-between max-md:[&_td]:gap-3 max-md:[&_td]:whitespace-normal max-md:[&_td]:py-[5px] max-md:[&_td]:before:text-[11px] max-md:[&_td]:before:text-muted-foreground max-md:[&_td]:before:content-[attr(data-label)]",
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-start align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pe-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pe-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
