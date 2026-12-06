import { Suspense } from "react"

import { LogoutButton } from "@/components/logout-button"
import { AppSidebar, AppMobileNav, AppFrame, UpdatesBell } from "@/components/app-nav"
import { BaryonFire } from "@/components/baryon-fire"
import { HiddenTabGuard } from "@/components/hidden-tab-guard"
import { SessionProvider } from "@/components/session-context"
import { ThemeToggle } from "@/components/theme-toggle"
import { Toaster } from "@/components/ui/sonner"
import { currentUser } from "@/lib/current-user"

const ROLE_LABEL = {
  management: "مدیریت",
  secretary: "پذیرش",
  line: "لاین",
  sales: "فروش",
} as const

/**
 * پوستهٔ طرح «ویشنو»: سایدبار سفید ۲۴۸ پیکسل سمت راست در دسکتاپ،
 * و تب‌بار پایین در موبایل (تصمیم مالک — منشی وسط کار با گوشی کار می‌کند).
 */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser()

  return (
    // قد ثابت پوسته: صفحه‌های تمام‌قد (نوبت‌ها) ستون‌های خودشان را اسکرول
    // می‌کنند و بقیهٔ صفحه‌ها داخل `main` اسکرول می‌شوند
    <SessionProvider value={{ role: user.role, lineId: user.lineId, owner: user.owner, preferenceKey: `${user.tenantId}:${user.id}` }}>
    <HiddenTabGuard hidden={user.hiddenTabs} owner={user.owner} />
    <div className="flex h-dvh">
      <Toaster position="top-center" />
      <BaryonFire />

      {/* عرض ۲۴۸ و پد عمودی ۲۲ مستقیم از بوم طرح (`4b`) — `w-54` قبلی ۲۱۶ بود */}
      <aside className="sticky top-0 hidden h-dvh w-62 flex-none flex-col gap-6 border-s bg-sidebar px-4 py-[22px] md:flex">
        <div className="flex items-center gap-2.5 px-1.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-primary font-heading text-sm font-semibold text-primary-foreground">
            و
          </div>
          <span className="font-heading text-[15px] font-semibold">ویشنو</span>
        </div>
        <Suspense fallback={<nav aria-label="بخش‌های کلینیک" className="flex-1" />}>
          <AppSidebar role={user.role} owner={user.owner} hidden={user.hiddenTabs} />
        </Suspense>
        <div className="flex items-center gap-2.5 border-t pt-3">
          <span className="flex size-8 flex-none items-center justify-center rounded-full bg-accent text-xs font-medium text-accent-foreground">
            {user.name.slice(0, 1)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium">{user.name}</span>
            <span className="block text-[10.5px] text-muted-foreground">{ROLE_LABEL[user.role]}</span>
          </span>
          <UpdatesBell />
          <ThemeToggle />
          <LogoutButton />
        </div>
      </aside>

      {/* نوار بالای موبایل و `main` — کلاینت است چون «روزِ من» روی موبایل
          پوسته ندارد (طرح `9a` صفحهٔ مستقل گوشی است) ولی روی دسکتاپ دارد */}
      <AppFrame>{children}</AppFrame>

      <Suspense fallback={null}>
        <AppMobileNav role={user.role} owner={user.owner} hidden={user.hiddenTabs} />
      </Suspense>
    </div>
    </SessionProvider>
  )
}
