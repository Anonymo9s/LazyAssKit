"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import {
  Activity,
  Bot,
  ClipboardList,
  Home,
  Users,
  CalendarDays,
  Wrench,
  BellRing,
  FileSignature,
  Rss,
  Sparkles,
  Syringe,
  Layers,
  Calculator,
  CalendarCheck,
  Wallet,
  KeyRound,
  MessageSquareHeart,
  ContactRound,
  ScrollText,
  Send,
  Settings,
  UserCog,
  Ellipsis,
  ChevronDown,
  type LucideIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { groupNavigation, matchesNavigationQuery, pathMatches } from "@/lib/app-guide"
import { PageHelp } from "@/components/page-help"
import { Input } from "@/components/ui/input"
import { apiFetch } from "@/components/fetcher"
import { toPersianDigits } from "@/lib/digits"
import { lowStockCount } from "@/lib/stock"
import type { UserRole } from "@/lib/session"
import { UPDATES } from "@/lib/updates"
import { GlobalSearch } from "@/components/global-search"
import { LogoutButton } from "@/components/logout-button"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * `roles` همان allowlist مسیرهای `API` است — منوی هر نقش دقیقاً همان چیزی را
 * نشان می‌دهد که سرور هم بهش اجازه می‌دهد. `owner` یعنی فقط مالک سیستم.
 * (پنهان‌کردن لینک امنیت نیست؛ سرور جای خودش `403` می‌دهد.)
 */
export type NavLink = {
  href: string
  label: string
  icon: LucideIcon
  roles: readonly UserRole[]
  owner?: boolean
  /**
   * نشان عددِ کار عقب‌مانده. `pending` خدمت‌های منتظر تأیید است و `stock`
   * قلم‌های کسری‌دارِ انبار — هر دو فقط برای نقشی که کارش دست اوست.
   */
  badge?: "pending" | "stock"
}

/**
 * شمار خدمت‌های تأییدنشدهٔ امروز. یک `fetch` سبک هر دو دقیقه؛ همان مسیری که
 * خودِ صفحهٔ «تأییدها» می‌خواند، پس جای نگه‌داری تازه‌ای نمی‌سازد.
 */
/**
 * شمار ورودی‌های تازهٔ «به‌روزرسانی‌ها» که این مرورگر هنوز ندیده (فاز ۶).
 * `UPDATES` تازه‌ترین‌اول است و فقط از سر اضافه می‌شود، پس «دیده‌شده» همان
 * طولِ فهرست در آخرین بازدید است. دیدنِ صفحه، بج را صفر می‌کند.
 */
function useUnseenUpdates(pathname: string): number {
  const [unseen, setUnseen] = React.useState(0)
  React.useEffect(() => {
    const key = "vishnu:updates-seen"
    if (pathMatches(pathname, "/updates")) localStorage.setItem(key, String(UPDATES.length))
    const seen = Number(localStorage.getItem(key) ?? 0) || 0
    // `setState` داخل تایمر، نه همگام در بدنهٔ `effect` (قاعدهٔ lint)
    const t = window.setTimeout(() => setUnseen(Math.max(0, UPDATES.length - seen)), 0)
    return () => window.clearTimeout(t)
  }, [pathname])
  return unseen
}

function usePendingCount(enabled: boolean): number {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => {
    if (!enabled) return
    let live = true
    const tick = () =>
      apiFetch<{ count: number; backlogCount: number }>("/api/v1/service-records/pending")
        .then((r) => live && setCount(r.count + r.backlogCount))
        .catch(() => {})
    tick()
    const timer = setInterval(tick, 120_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [enabled])
  return count
}

/**
 * شمار قلم‌های کسری‌دار. مسیرِ تازه‌ای ساخته نشد: همان `GET /consumables`ِ خودِ
 * صفحهٔ انبار خوانده و **کلاینتی** شمرده می‌شود، با همان `stockLevel`ی که ردیف
 * صفحه رنگ می‌گیرد — دو منبعِ حقیقت برای یک عدد یعنی دو عددِ متفاوت.
 * ponytail: فهرست کامل می‌آید؛ اگر انبار روزی هزار قلم شد، `?low=1` سرور لازم می‌شود.
 */
function useLowStockCount(enabled: boolean): number {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => {
    if (!enabled) return
    let live = true
    const tick = () =>
      apiFetch<Parameters<typeof lowStockCount>[0]>("/api/v1/consumables")
        .then((rows) => live && setCount(lowStockCount(rows)))
        .catch(() => {})
    tick()
    const timer = setInterval(tick, 120_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [enabled])
  return count
}

const ALL = ["management", "secretary", "line", "sales"] as const

/** تب‌بار موبایل بیش از شش خانه جا ندارد — بقیه زیر «بیشتر» می‌روند */
/**
 * منو عمداً کوتاه شد (تصمیم مالک ۲۰۲۶-۰۸-۱۱): «بیماران» زیر پذیرش رفت،
 * «ویزیت» در «روزِ من» ادغام شد، و «ثبت خدمت» فقط از داخل صفحهٔ جلسه یا
 * پروندهٔ بیمار باز می‌شود. صفحهٔ **جلسه** آیتم منو ندارد — با زدن روی هر نوبت
 * (در «روزِ من»، «جریان امروز»، «نوبت‌ها» و «تأییدها») باز می‌شود.
 */
const primary: NavLink[] = [
  // منشی این را نمی‌بیند (v1.51): `/` برای نقش `secretary` به `/flow` هدایت
  // می‌شود (تصمیم مالک ۲۰۲۶-۰۸-۱۰)، پس «داشبورد» و «جریان امروز» دو دکمهٔ
  // کنارِ هم بودند که به یک صفحه می‌رفتند.
  // فروش خانهٔ «داشبورد بازاریابی» است؛ داشبورد عملیاتی فقط مدیریت و لاین
  { href: "/", label: "داشبورد", icon: Home, roles: ["management", "line"] },
  // صفحهٔ خانهٔ پذیرش (تصمیم مالک ۲۰۲۶-۰۸-۱۰) — پزشک هم صف خودش را از همین‌جا
  // می‌بیند، و کارِ تأیید هم همین‌جاست، پس نشان عدد روی همین آیتم می‌نشیند
  // «امروز» (v1.76): جریان روز، پذیرش (با دکمه در همان صفحه) و برای پزشک
  // «روزِ من» — یک مقصد برای کار روزانهٔ هر نقش، نه سه صفحهٔ هم‌جوار.
  // `/reception` و `/my-day`ِ پزشک به همین‌جا هدایت می‌شوند؛ لینک قدیمی نمی‌شکند.
  {
    href: "/flow",
    label: "امروز",
    icon: Activity,
    roles: ["management", "secretary", "line"],
    badge: "pending",
  },
  { href: "/appointments", label: "نوبت", icon: CalendarDays, roles: ALL },
  { href: "/waitlist", label: "صف انتظار", icon: CalendarDays, roles: ["management", "secretary"] },
  { href: "/recalls", label: "پیگیری", icon: BellRing, roles: ALL },
]

const secondary: NavLink[] = [
  // پزشک «روزِ من» را در «امروز» دارد؛ این آیتم فقط برای مدیری است که خودش هم ویزیت می‌کند
  { href: "/my-day", label: "روزِ من", icon: CalendarCheck, roles: ["management"] },
  { href: "/cash", label: "صندوق", icon: Wallet, roles: ["management", "secretary"] },
  // `/manager` حذف از منو — محتوا داخل `/` ادغام شد (۲۰۲۶-۱۱-۱۴)
  // گزارش پیگیری‌ها صفحه داشت ولی هیچ لینکی در منو نداشت (فاز ۴)
  { href: "/recalls/report", label: "گزارش پیگیری", icon: ClipboardList, roles: ["management"] },
  // هر سه زیر گروه «بازاریابی» در سایدبار / شیت بیشتر (نه تب جدا بالای منو)
  { href: "/basirat", label: "داشبورد بازاریابی", icon: Sparkles, roles: ["management", "sales"] },
  { href: "/sms-marketing", label: "پیامک تبلیغاتی", icon: Send, roles: ["management", "sales"] },
  { href: "/leads", label: "فهرست تماس", icon: ContactRound, roles: ["management", "sales"] },
  { href: "/reviews", label: "نظرات", icon: MessageSquareHeart, roles: ["management", "secretary", "sales"] },
  { href: "/patients", label: "بیماران", icon: Users, roles: ALL },
  { href: "/services", label: "خدمات", icon: Wrench, roles: ALL },
  { href: "/packages", label: "دوره‌ها", icon: Layers, roles: ["management", "secretary", "sales"] },
  {
    href: "/contracts",
    label: "قراردادها",
    icon: FileSignature,
    roles: ["management", "sales"],
  },
  // برچسب «انبار» است نه «مصرفی‌ها»: خودِ صفحه از اول تیترش «انبار» بود و
  // «وسایل» هم آن‌جاست، که مصرفی نیست (تصمیم مالک ۲۰۲۶-۰۸-۱۵)
  {
    href: "/consumables",
    label: "انبار",
    icon: Syringe,
    roles: ["management", "secretary"],
    badge: "stock",
  },
  { href: "/settlements", label: "تسویهٔ ماهانه", icon: Calculator, roles: ["management", "sales"] },
  // «صف انتظار» فقط در primary است — تکرار با همان `/waitlist` کلید تکراری React می‌ساخت
  // دفتر حسابرسی — مثل مسیرِ `GET /audit-logs` برای همهٔ مدیریت، نه فقط مالک
  { href: "/audit", label: "حسابرسی", icon: ScrollText, roles: ["management"] },
  // ساعت شیفت و تعطیلی کلینیک — همان فهرست نقشِ `PATCH /tenant-settings`
  // «به‌روزرسانی‌ها» آیتم منو نیست (v1.76): زنگِ پای سایدبار و شیت «بیشتر» است
  { href: "/settings", label: "تنظیمات کلینیک", icon: Settings, roles: ["management"] },
  { href: "/users", label: "کاربران", icon: UserCog, roles: ["management"], owner: true },
  { href: "/api-tokens", label: "توکن‌های API", icon: KeyRound, roles: ["management"], owner: true },
  // هاب Vishnu Keeper. دفتر خارجی `/office` عمداً منو ندارد — deep-link مالک.
  { href: "/baryon", label: "نگهبان", icon: Bot, roles: ["management"] },
]

/** پنهان‌بودن: هم `href` کامل، هم پایهٔ بدون `?` (مثلاً `/marketing` همهٔ تب‌ها را مخفی می‌کند) */
function isNavHidden(href: string, hidden: readonly string[]) {
  if (hidden.includes(href)) return true
  const base = href.split("?")[0] ?? href
  return hidden.includes(base)
}

/** فیلتر مشترک منوی دسکتاپ و موبایل — export برای آزمون LAZ-33 */
export function visible(links: NavLink[], role: UserRole, owner: boolean, hidden: readonly string[] = []) {
  return links.filter((l) => {
    if (!l.roles.includes(role)) return false
    if (l.owner && !owner) return false
    // لینک‌های فقط‌مالک (کاربران / توکن‌های API) با `hiddenTabs` پنهان نمی‌شوند —
    // وگرنه مالکِ واقعی منوی ساخت توکن را «ساخته‌نشده» می‌بیند (LAZ-33).
    if (l.owner && owner) return true
    return !isNavHidden(l.href, hidden)
  })
}

/** همهٔ مقصدهایی که یک نقش می‌تواند ببیند — برای فرم «تب‌های پنهان» در صفحهٔ کاربران */
export function navLinksForRole(role: UserRole, owner: boolean): { href: string; label: string }[] {
  return visible([...primary, ...secondary], role, owner).map(({ href, label }) => ({ href, label }))
}

/**
 * پنج خانهٔ اول تب‌بار موبایل، به تفکیک نقش (تصمیم مالک ۲۰۲۶-۰۸-۱۷).
 * خانهٔ ششم همیشه «بیشتر» است. سایدبار دسکتاپ دست‌نخورده می‌ماند.
 *
 * فقط **ترتیب** را می‌گوید، نه دسترسی: هر `href` باز هم از `visible` رد
 * می‌شود، پس نقشی که به لینکی دسترسی ندارد آن خانه را نمی‌بیند و جایش از
 * بقیهٔ لینک‌های خودش پر می‌شود. یعنی این جدول هیچ‌وقت نمی‌تواند دسترسی
 * اضافه کند.
 */
const ROLE_TABS: Record<UserRole, readonly string[]> = {
  // میز کار امروز + یادآوری فردا روی /flow؛ پیگیری کامل زیر «بیشتر» (Build ۲۰۲۶-۱۱-۱۴)
  secretary: ["/flow", "/appointments", "/waitlist", "/cash", "/patients"],
  line: ["/flow", "/patients", "/appointments", "/recalls", "/services"],
  // `/basirat` عمداً اینجا نیست — با SMS و نظرات زیر گروه «بازاریابی» در «بیشتر»
  management: ["/", "/flow", "/appointments", "/cash", "/waitlist"],
  sales: ["/basirat", "/patients", "/recalls", "/packages", "/settlements"],
}

/**
 * سایدبار دسکتاپ هم همین پنج‌تا را بالا و **بقیه را زیر «بیشتر»** می‌گذارد
 * (v1.76). مدیر ۲۴ مقصد می‌دید و منشی ۱۴؛ کار روزانه پنج‌تاست.
 */
const TAB_SLOTS = 5
/** تب‌بار موبایل چهار خانه + «بیشتر» (v1.79): پنج خانه روی ۳۶۰ پیکسل برچسب‌ها را می‌برید */
const MOBILE_SLOTS = 4

/**
 * تب‌بار و فهرست «بیشتر» را با هم می‌سازد تا **هیچ لینکی از قلم نیفتد** —
 * هر چه در تب‌بار نیست حتماً در شیت «بیشتر» هست.
 */
function mobileNav(role: UserRole, owner: boolean, hidden: readonly string[], slots = TAB_SLOTS) {
  const all = visible([...primary, ...secondary], role, owner, hidden)
  const tabs: NavLink[] = []
  for (const href of ROLE_TABS[role]) {
    const link = all.find((l) => l.href === href)
    if (link) tabs.push(link)
  }
  // اگر نقشی به بعضی از خانه‌های جدولش دسترسی نداشت، جای خالی با ترتیب طبیعی
  // منو پر می‌شود تا تب‌بار هیچ‌وقت ناقص نماند
  for (const link of all) {
    if (tabs.length >= slots) break
    if (!tabs.includes(link)) tabs.push(link)
  }
  const shown = tabs.slice(0, slots)
  return { tabs: shown, more: all.filter((l) => !shown.includes(l)) }
}

function isActive(pathname: string, href: string, search = "") {
  const qIndex = href.indexOf("?")
  const path = qIndex >= 0 ? href.slice(0, qIndex) : href
  const query = qIndex >= 0 ? href.slice(qIndex + 1) : ""
  if (!pathMatches(pathname, path)) return false
  if (!query) return true
  const want = new URLSearchParams(query)
  const have = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
  const wantTab = want.get("tab")
  if (wantTab) {
    const haveTab = have.get("tab") ?? (path === "/marketing" ? "pulse" : null)
    return haveTab === wantTab
  }
  for (const [key, value] of want) {
    if (have.get(key) !== value) return false
  }
  return true
}

/**
 * سایدبار دسکتاپ — عرض ۲۴۸ پیکسل، سمت راست (طرح «ویشنو»).
 * آیتم فعال: tint ده‌درصدی رنگ اصلی با متن هم‌رنگ؛ بقیه خاکستری خنثی.
 */
export function AppSidebar({ role, owner, hidden = [] }: { role: UserRole; owner: boolean; hidden?: readonly string[] }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams.toString()
  const [query, setQuery] = React.useState("")
  const canConfirm = role === "management" || role === "secretary"
  const pending = usePendingCount(canConfirm)
  const lowStock = useLowStockCount(canConfirm)
  const badgeCount = (link: NavLink) =>
    link.badge === "pending" ? pending : link.badge === "stock" ? lowStock : 0
  const item = (link: NavLink) => {
    const active = isActive(pathname, link.href, search)
    const Icon = link.icon
    const count = badgeCount(link)
    return (
      <Link
        key={link.href}
        href={link.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          // متریک آیتم منو از بوم `4b`: ارتفاع ۴۱، شعاع ۱۱، پد ۱۰/۱۳، فاصلهٔ ۱۱، متن ۱۳٫۵
          "flex items-center gap-[11px] rounded-[11px] px-[13px] py-[10px] text-[13.5px] transition-colors",
          active
            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
            : "text-secondary-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Icon className="size-[17px]" strokeWidth={1.5} />
        <span className="min-w-0 flex-1 truncate">{link.label}</span>
        {count > 0 && (
          <span className="flex-none rounded-full bg-status-noshow/12 px-[7px] py-[2px] text-[11px] font-medium text-status-noshow-fg tabular-nums">
            {toPersianDigits(String(count))}
          </span>
        )}
      </Link>
    )
  }

  // همان تقسیمِ تب‌بار موبایل: پنج مقصد روزانه بالا، بقیه گروه‌بندی‌شده زیر «بیشتر»
  const { tabs, more } = mobileNav(role, owner, hidden)
  const q = query.trim()
  const moreGroups = groupNavigation(more)
    .map((group) => ({ ...group, links: group.links.filter((link) => matchesNavigationQuery(`${group.title} ${link.label}`, q)) }))
    .filter((group) => group.links.length > 0)
  const moreActive = more.some((link) => isActive(pathname, link.href, search))
  const moreBadge = more.reduce((sum, link) => sum + badgeCount(link), 0)
  return (
    <nav aria-label="بخش‌های کلینیک" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {/* جست‌وجوی سراسری (v1.78) بالای منو: بیمار و بخش، از هر صفحه، `Ctrl+K` */}
      <GlobalSearch
        links={visible([...primary, ...secondary], role, owner, hidden)}
        className="mb-2 flex min-h-[38px] items-center gap-2 rounded-[11px] border bg-background px-3 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      />
      {tabs.map(item)}
      {more.length > 0 && (
        <details
          // با تغییر مسیر دوباره ساخته می‌شود تا «باز بودن» دنبال صفحهٔ فعال برود
          key={`${pathname}?${search}:${moreActive}`}
          className="group mt-2 shrink-0 rounded-xl border border-transparent open:border-sidebar-border"
          open={moreActive || Boolean(q)}
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-[11px] rounded-[11px] px-[13px] text-[13.5px] text-secondary-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <Ellipsis className="size-[17px]" strokeWidth={1.5} />
            <span className="flex-1">بیشتر</span>
            {moreBadge > 0 && (
              <span className="rounded-full bg-status-noshow/12 px-2 text-[11px] text-status-noshow-fg tabular-nums" aria-label="کار نیازمند رسیدگی">
                {toPersianDigits(String(moreBadge))}
              </span>
            )}
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="flex flex-col gap-2 p-1">
            <label htmlFor="desktop-nav-search" className="sr-only">جست‌وجوی بخش‌ها</label>
            <Input id="desktop-nav-search" type="search" placeholder="پیداکردن بخش…" value={query} onChange={(event) => setQuery(event.target.value)} className="shrink-0" />
            {moreGroups.length === 0 && <p role="status" className="p-3 text-xs text-muted-foreground">بخشی با این نام پیدا نشد؛ عبارت را کوتاه‌تر کنید.</p>}
            {moreGroups.map((group) => (
              <div key={group.id}>
                <p className="px-[13px] pb-1 pt-2 text-[11px] font-medium text-muted-foreground">{group.title}</p>
                <div className="space-y-0.5">{group.links.map(item)}</div>
              </div>
            ))}
          </div>
        </details>
      )}
    </nav>
  )
}

/**
 * زنگ «به‌روزرسانی‌ها» (v1.76) — به‌جای آیتم منو. پای سایدبار دسکتاپ و در
 * شیت «بیشتر» موبایل می‌نشیند؛ تا تغییرات تازه دیده نشوند شمارش دارد.
 */
export function UpdatesBell({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()
  const unseen = useUnseenUpdates(pathname)
  return (
    <Link
      href="/updates"
      onClick={onNavigate}
      aria-label={unseen > 0 ? `${toPersianDigits(String(unseen))} به‌روزرسانی تازه` : "به‌روزرسانی‌ها"}
      aria-current={isActive(pathname, "/updates") ? "page" : undefined}
      className="relative flex size-8 flex-none items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <Rss className="size-4" strokeWidth={1.6} />
      {unseen > 0 && (
        <span className="absolute -top-0.5 -end-0.5 min-w-[15px] rounded-full bg-status-noshow px-[3px] text-[9px] leading-[15px] font-medium text-white tabular-nums">
          {toPersianDigits(String(unseen))}
        </span>
      )}
    </Link>
  )
}

/**
 * صفحه‌هایی که روی **موبایل** پوستهٔ اپ ندارند. کارت `9a` یک صفحهٔ مستقل گوشی
 * است و پزشک وسط درمان صفحهٔ تمام‌قد می‌خواهد؛ روی دسکتاپ ولی سایدبار سر جایش
 * می‌ماند تا همان صفحه از هر پلتفرمی قابل استفاده باشد.
 */
const MOBILE_BARE = ["/my-day"]

export function isMobileBare(pathname: string): boolean {
  return MOBILE_BARE.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * ستون محتوا: نوار بالای موبایل بعلاوهٔ `main`. کلاینت است چون باید بداند روی
 * کدام مسیر ایستاده — صفحهٔ «بدون پوستهٔ موبایل» نه نوار بالا می‌خواهد نه
 * فضای خالیِ تب‌بار.
 */
export function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHelp />
      {/*
       * نوار بالای موبایل برداشته شد (۲۰۲۶-۰۸-۱۷). ۵۷ پیکسل از ۸۷۴ می‌گرفت و
       * فقط برند و دو دکمهٔ کم‌مصرف داشت، در حالی که سربرگ خودِ هر صفحه همان
       * پایین عنوان و تاریخ را می‌گوید. برند و کلید تم و خروج به شیت «بیشتر»
       * رفتند — منتقل شدند، حذف نشدند.
       *
       * `min-h-0` و `flex` لازم‌اند تا صفحه‌های تمام‌قد (مثل نوبت‌ها) بتوانند
       * ستون‌های اسکرول‌شوندهٔ خودشان را داشته باشند.
       */}
      <main
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto",
          // جای تب‌بار: ارتفاع ۶۴ بعلاوهٔ ناحیهٔ امن پایین آیفون
          "pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0",
        )}
      >
        {children}
      </main>
    </div>
  )
}

/**
 * تب‌بار پایین صفحه برای موبایل — انگشت شست به آن می‌رسد، سایدبار نمی‌رسد.
 *
 * روی `/my-day` هم می‌ماند (۲۰۲۶-۰۸-۱۷): آن صفحه با `MOBILE_BARE` نوار بالا
 * را از دست می‌داد و **صفر** عنصر ناوبری داشت، یعنی پزشکی که واردش می‌شد جز
 * `back` مرورگر راهی بیرون نداشت.
 */
export function AppMobileNav({ role, owner, hidden = [] }: { role: UserRole; owner: boolean; hidden?: readonly string[] }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams.toString()
  const canConfirm = role === "management" || role === "secretary"
  const pending = usePendingCount(canConfirm)
  const lowStock = useLowStockCount(canConfirm)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [moreQuery, setMoreQuery] = React.useState("")
  const badgeCount = (badge: NavLink["badge"]) =>
    badge === "pending" ? pending : badge === "stock" ? lowStock : 0
  const { tabs, more } = mobileNav(role, owner, hidden, MOBILE_SLOTS)
  const moreGroups = groupNavigation(moreQuery.trim() ? visible([...primary, ...secondary], role, owner, hidden) : more)
    .map((group) => ({ ...group, links: group.links.filter((link) => matchesNavigationQuery(`${group.title} ${link.label}`, moreQuery)) }))
    .filter((group) => group.links.length > 0)
  const moreActive = more.some((l) => isActive(pathname, l.href, search))
  const badgeLabel = (badge: NavLink["badge"], count: number) =>
    badge === "stock" ? `${count} قلم کسری انبار` : `${count} خدمت منتظر تأیید`
  // کف لمسی ۴۴ پیکسل؛ ۶۴ ارتفاع کل خانه با برچسب زیر آیکن
  const tabClass = (active: boolean) =>
    cn(
      "flex min-h-[64px] flex-1 flex-col items-center justify-center gap-[3px] px-1 text-[11px] transition-colors",
      active ? "text-primary" : "text-muted-foreground",
    )
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
      {tabs.map(({ href, label, icon: Icon, badge }) => {
        const count = badgeCount(badge)
        return (
          <Link key={href} href={href} className={tabClass(isActive(pathname, href, search))}>
            <span className="relative">
              <Icon className="size-5" strokeWidth={1.5} />
              {count > 0 && (
                <span
                  className="absolute -top-1 -end-1.5 min-w-[15px] rounded-full bg-status-noshow px-[3px] text-[9px] leading-[15px] font-medium text-white tabular-nums"
                  aria-label={badgeLabel(badge, count)}
                >
                  {toPersianDigits(String(count))}
                </span>
              )}
            </span>
            <span className="max-w-full truncate">{label}</span>
          </Link>
        )
      })}
      <button
        type="button"
        onClick={() => { setMoreQuery(""); setMoreOpen(true) }}
        aria-label="بخش‌های بیشتر"
        className={tabClass(moreActive)}
      >
        <Ellipsis className="size-5" strokeWidth={1.5} />
        <span>بیشتر</span>
      </button>

      {/*
       * شیت به‌جای منوی کشویی: بیست مقصد در یک `DropdownMenu` بلندتر از خودِ
       * صفحه می‌شد. شبکهٔ دو ستونه با خانه‌های ۵۶ پیکسلی همه را در یک پرده
       * می‌آورد. برند و کلید تم و خروج هم که از نوار بالا برداشته شدند
       * همین‌جا نشسته‌اند.
       */}
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent className="gap-3">
          <DialogHeader className="relative">
            <DialogTitle>ویشنو</DialogTitle>
            <DialogDescription>بقیهٔ بخش‌ها</DialogDescription>
            <div className="absolute end-8 top-0">
              <UpdatesBell onNavigate={() => setMoreOpen(false)} />
            </div>
          </DialogHeader>
          <GlobalSearch
            links={visible([...primary, ...secondary], role, owner, hidden)}
            className="flex min-h-[44px] items-center gap-2 rounded-[11px] border bg-background px-3 text-[13px] text-muted-foreground"
          />
          <label htmlFor="mobile-nav-search" className="sr-only">جست‌وجوی بخش‌های بیشتر</label>
          <Input id="mobile-nav-search" type="search" placeholder="پیداکردن بخش…" value={moreQuery} onChange={(event) => setMoreQuery(event.target.value)} />
          {moreGroups.map((group) => (
            <section key={group.id} className="space-y-2">
              <h2 className="text-xs font-medium text-muted-foreground">{group.title}</h2>
              <div className="grid grid-cols-2 gap-2">
            {group.links.map(({ href, label, icon: Icon, badge }) => {
              const count = badgeCount(badge)
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={isActive(pathname, href, search) ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex min-h-[56px] items-center gap-[10px] rounded-[11px] border px-[12px] py-[10px] text-[12.5px] transition-colors",
                    isActive(pathname, href, search)
                      ? "border-transparent bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                      : "text-secondary-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-[18px] shrink-0" strokeWidth={1.5} />
                  <span className="min-w-0 flex-1 leading-[1.35]">{label}</span>
                  {/* «انبار» زیر «بیشتر» است — بدون این، کسری روی موبایل اصلاً دیده نمی‌شد */}
                  {count > 0 && (
                    <span
                      className="shrink-0 rounded-full bg-status-noshow/12 px-[7px] py-[2px] text-[11px] font-medium text-status-noshow-fg tabular-nums"
                      aria-label={badgeLabel(badge, count)}
                    >
                      {toPersianDigits(String(count))}
                    </span>
                  )}
                </Link>
              )
            })}
              </div>
            </section>
          ))}
          {moreGroups.length === 0 &&
            <p role="status" className="p-3 text-sm text-muted-foreground">بخشی با این نام پیدا نشد.</p>}
          {/*
           * برچسب کنار هر آیکن لازم است: در نوار بالا این دو کنار برند بودند و
           * جایشان معلوم بود، ولی ته یک شیت دو آیکنِ بی‌متن معما می‌شوند —
           * مخصوصاً `LogoutButton` که `ghost` است و تا لمس نشود دیده نمی‌شود.
           */}
          <div className="flex items-center justify-between gap-2 border-t pt-3 text-[12.5px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <ThemeToggle />
              تغییر تم
            </span>
            <span className="flex items-center gap-1">
              خروج از حساب
              <LogoutButton />
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </nav>
  )
}
