import Link from "next/link"
import { redirect } from "next/navigation"
import { BellRing, CalendarDays, ClipboardPlus, Users } from "lucide-react"

import { ManagerView } from "./manager/manager-view"
import { currentUser } from "@/lib/current-user"
import { isPathHidden } from "@/lib/hidden-tabs"
import { formatJalaliLong } from "@/lib/date"

/** میان‌برهای لاین — خانهٔ سبک بدون اعداد کل کلینیک */
const LINE_SHORTCUTS = [
  { href: "/patients", label: "بیماران من", desc: "پرونده‌های لاین خودتان", icon: Users },
  { href: "/appointments", label: "نوبت‌ها", desc: "نوبت‌های امروز", icon: CalendarDays },
  { href: "/service-records/new", label: "ثبت خدمت", desc: "ثبت کار انجام‌شده", icon: ClipboardPlus },
  { href: "/recalls", label: "پیگیری", desc: "یادآوری بیماران", icon: BellRing },
] as const

/**
 * داشبورد عملیاتی (`/`):
 * - مدیریت → همان محتوای سابق داشبورد مدیر
 * - فروش → خانهٔ بازاریابی
 * - منشی → امروز
 * - لاین → میان‌بر
 */
export default async function DashboardPage() {
  const user = await currentUser()
  if (user.role === "secretary" && !isPathHidden("/flow", user.hiddenTabs)) redirect("/flow")
  if (user.role === "sales" && !isPathHidden("/basirat", user.hiddenTabs)) redirect("/basirat")
  if (user.role === "management") return <ManagerView />

  return (
    <div className="flex flex-col">
      <header className="border-b bg-card px-[26px] py-[22px]">
        <div className="text-[12.5px] text-muted-foreground">{formatJalaliLong(new Date())}</div>
        <h1 className="mt-[3px] text-[25px] font-medium">سلام {user.name}</h1>
      </header>
      <div className="grid gap-[14px] px-[26px] py-5 sm:grid-cols-2 lg:grid-cols-4">
        {LINE_SHORTCUTS.map(({ href, label, desc, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="rounded-2xl border bg-card px-[17px] py-[15px] transition-colors hover:bg-surface-hover"
          >
            <span className="flex size-[40px] items-center justify-center rounded-[12px] bg-primary/[0.12] text-accent-foreground">
              <Icon className="size-[18px]" strokeWidth={1.5} />
            </span>
            <div className="mt-[12px] text-[13.5px] font-medium">{label}</div>
            <div className="mt-[4px] text-[11.5px] text-muted-foreground">{desc}</div>
          </Link>
        ))}
      </div>
    </div>
  )
}
