"use client"

import { CircleHelp } from "lucide-react"
import { usePathname } from "next/navigation"
import { NAV_GROUPS, pageGuideFor, pathMatches } from "@/lib/app-guide"
import { Button } from "@/components/ui/button"
import { ExcelExport } from "@/components/excel-export"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

export function PageHelp() {
  const pathname = usePathname()
  const guide = pageGuideFor(pathname)
  if (!guide) return null
  const group = NAV_GROUPS.find((entry) => entry.paths.some((path) => pathMatches(pathname, path)))
  return (
    <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b bg-card px-4 text-xs sm:px-6">
      <p className="min-w-0 truncate text-muted-foreground">
        {group ? `${group.title} / ` : ""}<span className="text-foreground">{guide.title}</span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
      <ExcelExport key={`export-${pathname}`} pathname={pathname} />
      <Dialog key={pathname}>
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon" className="size-10 shrink-0" aria-label={`راهنمای ${guide.title}`} title="راهنمای این صفحه">
            <CircleHelp className="size-[18px]" aria-hidden="true" />
          </Button>
        </DialogTrigger>
        <DialogContent dir="rtl" className="sm:max-w-lg">
          <DialogHeader className="pe-8">
            <DialogTitle>راهنمای {guide.title}</DialogTitle>
            <DialogDescription className="leading-7">{guide.purpose}</DialogDescription>
          </DialogHeader>
          <section className="space-y-2"><h2 className="font-medium">چه امکاناتی دارد؟</h2>
            <ul className="list-disc space-y-2 ps-5 leading-6">{guide.features.map((feature) => <li key={feature}>{feature}</li>)}</ul>
          </section>
          <section className="space-y-2"><h2 className="font-medium">چطور استفاده کنم؟</h2>
            <ol className="list-decimal space-y-2 ps-5 leading-7">{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          </section>
          {guide.caution && <p className="rounded-xl border bg-muted/50 p-3 text-sm leading-7">{guide.caution}</p>}
          <p className="text-xs leading-6 text-muted-foreground">دکمه‌ها و اطلاعات قابل مشاهده به نقش و دسترسی حساب شما بستگی دارند. این راهنما فقط توضیح می‌دهد و هیچ تغییری ثبت نمی‌کند.</p>
          <DialogFooter><DialogClose asChild><Button variant="outline">متوجه شدم</Button></DialogClose></DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  )
}
