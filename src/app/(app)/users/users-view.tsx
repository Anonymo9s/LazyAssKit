"use client"

// مدیریت کاربران — فقط مالک سیستم می‌بیندش (`API` هم مستقل چک می‌کند).
import * as React from "react"
import { toast } from "sonner"
import { KeyRound, LayoutList, Stethoscope, Trash2, UserCheck, UserMinus, UserPlus } from "lucide-react"
import { navLinksForRole } from "@/components/app-nav"

import { apiFetch } from "@/components/fetcher"
import {
  EmptyState,
  ListCard,
  ListRow,
  PageHeader,
  Skeleton,
  StatusPill,
  type PillTone,
} from "@/components/design-bits"
import { formatJalali } from "@/lib/date"
import { maskPhone, toPersianDigits } from "@/lib/digits"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

type Role = "management" | "secretary" | "line" | "sales"
type Line = { id: string; name: string; active: boolean }
type Provider = { id: string; name: string; type: string; lineId: string | null }
type User = {
  id: string
  name: string
  phone: string
  role: Role
  lineId: string | null
  /** ارائه‌دهندهٔ درمانیِ همین حساب (v1.41) — خالی یعنی این حساب درمان نمی‌کند */
  providerId: string | null
  providerName: string | null
  isOwner: boolean
  active: boolean
  /** تب‌های پنهان‌شده توسط مالک (۲۰۲۶-۰۹-۳۰) */
  hiddenTabs: string[]
  createdAt: string
}

/** فقط این دو نقش می‌توانند خودشان درمان کنند؛ منشی و فروش ارائه‌دهنده ندارند */
const CLINICAL_ROLES: Role[] = ["line", "management"]

const ROLE_META: Record<Role, { label: string; desc: string; tone: PillTone }> = {
  management: {
    label: "مدیر",
    desc: "همهٔ بخش‌ها جز ساخت کاربر و توکن API",
    tone: "blue",
  },
  sales: { label: "مدیر فروش", desc: "داشبورد، پیگیری، نوبت، فروش دوره", tone: "green" },
  secretary: { label: "منشی", desc: "پذیرش، نوبت، ثبت خدمت، پیگیری", tone: "amber" },
  line: { label: "پزشک / لاین", desc: "فقط بیماران و خدمات لاین خودش", tone: "gray" },
}

const NO_LINE = "none"
const NO_PROVIDER = "none"

export function UsersView() {
  const [rows, setRows] = React.useState<User[]>([])
  const [lines, setLines] = React.useState<Line[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [loading, setLoading] = React.useState(true)
  const [open, setOpen] = React.useState(false)
  const [resetTarget, setResetTarget] = React.useState<User | null>(null)
  const [providerTarget, setProviderTarget] = React.useState<User | null>(null)
  const [tabsTarget, setTabsTarget] = React.useState<User | null>(null)
  /** حساب‌های غیرفعال پیش‌فرض پنهان‌اند تا فهرست شلوغ نشود (۲۰۲۶-۰۹-۳۰) */
  const [showArchived, setShowArchived] = React.useState(false)
  const shown = showArchived ? rows : rows.filter((u) => u.active)
  const archivedCount = rows.filter((u) => !u.active).length

  const reload = React.useCallback(() => {
    apiFetch<User[]>("/api/v1/users")
      .then(setRows)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false))
  }, [])

  React.useEffect(() => {
    // `all=1`: کاربرِ نشسته روی لاینِ بایگانی‌شده باید نام لاینش را نشان دهد،
    // نه «—». فرمِ ساختِ کاربر پایین‌تر فقط لاین فعال می‌چیند
    apiFetch<Line[]>("/api/v1/lines?all=1")
      .then(setLines)
      .catch((e: Error) => toast.error(e.message))
    apiFetch<Provider[]>("/api/v1/providers")
      .then(setProviders)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  React.useEffect(() => {
    reload()
  }, [reload])

  /**
   * حذف واقعی (۲۰۲۶-۰۹-۳۰) — فقط برای حسابی که هیچ سابقه‌ای ندارد؛ سرور
   * حسابِ سابقه‌دار را با `409` رد می‌کند و آن را باید غیرفعال کرد.
   */
  async function removeUser(user: User) {
    if (!confirm(`حساب «${user.name}» برای همیشه حذف شود؟ اگر سابقه داشته باشد، حذف نمی‌شود.`)) return
    try {
      await apiFetch(`/api/v1/users/${user.id}?hard=1`, { method: "DELETE" })
      toast.success("حساب حذف شد")
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  /** غیرفعال‌سازی/فعال‌سازی — حذف واقعی تاریخچهٔ حسابرسی را می‌شکند */
  async function toggleActive(user: User) {
    const turningOff = user.active
    if (turningOff && !confirm(`حساب «${user.name}» غیرفعال شود؟`)) return
    try {
      if (turningOff) {
        await apiFetch(`/api/v1/users/${user.id}`, { method: "DELETE" })
      } else {
        await apiFetch(`/api/v1/users/${user.id}`, { method: "PATCH", body: { active: true } })
      }
      toast.success(turningOff ? "حساب غیرفعال شد" : "حساب دوباره فعال شد")
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const lineName = (id: string | null) => lines.find((l) => l.id === id)?.name ?? "—"

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="فقط مالک سیستم" title="کاربران">
        {archivedCount > 0 && (
          <Button variant="outline" size="sm" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "پنهان‌کردن بایگانی" : `بایگانی (${toPersianDigits(String(archivedCount))})`}
          </Button>
        )}
        <CreateUserDialog
          open={open}
          onOpenChange={setOpen}
          lines={lines}
          providers={providers}
          onCreated={reload}
        />
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">

      <ListCard>
        {loading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : shown.length ? (
          shown.map((u) => (
            <ListRow
              key={u.id}
              initial={u.name.slice(0, 1)}
              title={
                <>
                  {u.name}
                  {u.isOwner && <span className="ms-2 text-[11px] text-primary">مالک سیستم</span>}
                </>
              }
              subtitle={<span dir="ltr">{maskPhone(u.phone)}</span>}
            >
              <StatusPill tone={u.active ? ROLE_META[u.role].tone : "gray"}>
                {ROLE_META[u.role].label}
              </StatusPill>
              {!u.active && <StatusPill tone="gray">غیرفعال</StatusPill>}
              {u.role === "line" && (
                <span className="hidden text-[11.5px] text-muted-foreground sm:block">
                  {lineName(u.lineId)}
                </span>
              )}
              {CLINICAL_ROLES.includes(u.role) && (
                <span
                  className={`hidden text-[11.5px] sm:block ${
                    u.providerName ? "text-foreground" : "text-muted-foreground"
                  }`}
                >
                  {u.providerName ?? "بدون ارائه‌دهنده"}
                </span>
              )}
              <span className="hidden w-24 text-start text-[11px] text-muted-foreground sm:block">
                {formatJalali(u.createdAt)}
              </span>
              {CLINICAL_ROLES.includes(u.role) && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`اتصال ارائه‌دهنده به ${u.name}`}
                  title="اتصال ارائه‌دهنده"
                  onClick={() => setProviderTarget(u)}
                >
                  <Stethoscope className="size-4" />
                </Button>
              )}
              {!u.isOwner && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`تب‌های ${u.name}`}
                  title="تب‌های قابل‌دیدن"
                  onClick={() => setTabsTarget(u)}
                >
                  <LayoutList className="size-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`بازنشانی رمز ${u.name}`}
                title="بازنشانی رمز"
                onClick={() => setResetTarget(u)}
              >
                <KeyRound className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title={u.active ? "بایگانی (غیرفعال‌سازی)" : "فعال‌سازی"}
                aria-label={`${u.active ? "بایگانی" : "فعال‌سازی"} ${u.name}`}
                disabled={u.isOwner}
                onClick={() => toggleActive(u)}
              >
                {u.active ? <UserMinus className="size-4" /> : <UserCheck className="size-4" />}
              </Button>
              {!u.isOwner && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-status-canceled-fg"
                  aria-label={`حذف ${u.name}`}
                  title="حذف حساب"
                  onClick={() => removeUser(u)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </ListRow>
          ))
        ) : (
          <EmptyState icon={UserPlus}>هنوز کاربری ساخته نشده</EmptyState>
        )}
      </ListCard>

      <p className="text-[11.5px] text-muted-foreground">
        نقش بعد از ساخت قابل ویرایش نیست — برای تغییر نقش، حساب تازه بسازید. رمز فراموش‌شده را
        فقط مالک از همین فهرست بازنشانی می‌کند. حسابی که سابقه دارد حذف نمی‌شود و باید غیرفعال
        شود تا تاریخچهٔ حسابرسی دست‌نخورده بماند. نشان گوشی پزشکی، حسابِ ورود را به ارائه‌دهندهٔ
        درمانی وصل می‌کند — همان کسی که کارش در تسویه حساب می‌شود. نشان فهرست، تب را از منو برمی‌دارد و باز کردن همان آدرس را به صفحهٔ اول
        برمی‌گرداند. دسترسی نقش API عوض نمی‌شود.
      </p>
      </div>
      <ResetPasswordDialog user={resetTarget} onClose={() => setResetTarget(null)} />
      <HiddenTabsDialog key={tabsTarget?.id ?? "none"} user={tabsTarget} onClose={() => setTabsTarget(null)} onSaved={reload} />
      <LinkProviderDialog
        key={providerTarget?.id ?? "none"}
        user={providerTarget}
        providers={providers}
        lineName={lineName}
        onClose={() => setProviderTarget(null)}
        onSaved={reload}
      />
    </div>
  )
}

/**
 * تب‌های قابل‌دیدن هر کاربر (۲۰۲۶-۰۹-۳۰). فهرست از همان منوی نقش می‌آید؛
 * تیک‌نخورده یعنی پنهان. فقط منو را می‌بندد — گاردِ نقشِ `API` سر جایش است.
 */
function HiddenTabsDialog({ user, onClose, onSaved }: { user: User | null; onClose: () => void; onSaved: () => void }) {
  const links = React.useMemo(() => (user ? navLinksForRole(user.role, user.isOwner) : []), [user])
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set(user?.hiddenTabs ?? []))
  const [pending, setPending] = React.useState(false)
  if (!user) return null
  const toggle = (href: string, shown: boolean) =>
    setHidden((s) => {
      const next = new Set(s)
      if (shown) next.delete(href)
      else next.add(href)
      return next
    })
  async function save() {
    if (!user) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/users/${user.id}`, { method: "PATCH", body: { hiddenTabs: [...hidden] } })
      toast.success("تب‌های کاربر ذخیره شد")
      onSaved()
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>تب‌های {user.name}</DialogTitle>
        </DialogHeader>
        <div className="grid max-h-[60vh] gap-2 overflow-y-auto">
          {links.map((l) => (
            <label key={l.href} className="flex items-center gap-2.5 text-[12.5px]">
              <input
                type="checkbox"
                className="size-4 flex-none accent-primary"
                checked={!hidden.has(l.href)}
                onChange={(e) => toggle(l.href, e.target.checked)}
              />
              {l.label}
            </label>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">تیک‌نخورده از منوی این کاربر پنهان می‌شود.</p>
        <DialogFooter>
          <Button onClick={save} disabled={pending}>{pending ? "در حال ذخیره…" : "ذخیره"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * اتصال حسابِ ورود به ارائه‌دهندهٔ درمانی (v1.41).
 *
 * `users` می‌گوید «چه کسی وارد می‌شود» و `providers` می‌گوید «کارِ چه کسی در
 * تسویه حساب می‌شود». تا این نسخه هیچ پلی بینشان نبود.
 */
function LinkProviderDialog({
  user,
  providers,
  lineName,
  onClose,
  onSaved,
}: {
  user: User | null
  providers: Provider[]
  lineName: (id: string | null) => string
  onClose: () => void
  onSaved: () => void
}) {
  // انتخابِ اولیه از خودِ کاربر می‌آید و والد با `key` این جزء را با هر هدفِ
  // تازه از نو می‌سازد — `setState` داخل `effect` قاعدهٔ کامپایلر `React` را
  // می‌شکست (`tsc` نمی‌گیردش، `lint` می‌گیرد)
  const [value, setValue] = React.useState(user?.providerId ?? NO_PROVIDER)
  const [pending, setPending] = React.useState(false)

  // ارائه‌دهندهٔ لاینِ دیگر را سرور `400` می‌کند، پس اصلاً پیشنهاد نمی‌شود.
  // ارائه‌دهندهٔ بی‌لاین همه‌جا مجاز است.
  const options = user?.lineId
    ? providers.filter((p) => !p.lineId || p.lineId === user.lineId)
    : providers

  async function save() {
    if (!user) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/users/${user.id}`, {
        method: "PATCH",
        body: { providerId: value === NO_PROVIDER ? null : value },
      })
      toast.success(value === NO_PROVIDER ? "اتصال ارائه‌دهنده برداشته شد" : "ارائه‌دهنده وصل شد")
      onSaved()
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={!!user} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>ارائه‌دهندهٔ {user?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="u-provider">ارائه‌دهنده</Label>
          <Select value={value} onValueChange={setValue}>
            <SelectTrigger id="u-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PROVIDER}>بدون ارائه‌دهنده</SelectItem>
              {options.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} · {p.type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {user?.lineId
              ? `فقط ارائه‌دهندگان لاین «${lineName(user.lineId)}» و ارائه‌دهندگان بی‌لاین.`
              : "این حساب لاین ندارد، پس همهٔ ارائه‌دهندگان در فهرست‌اند."}{" "}
            هر ارائه‌دهنده فقط به یک حساب وصل می‌شود.
          </p>
        </div>
        <DialogFooter>
          <Button type="button" disabled={pending} onClick={() => void save()}>
            {pending ? "در حال ذخیره…" : "ذخیره"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** بازنشانی رمز — فقط مالک؛ نشست‌های بازِ کاربر تا انقضای کوکی (سقف ۱۲ ساعت) معتبر می‌مانند */
function ResetPasswordDialog({ user, onClose }: { user: User | null; onClose: () => void }) {
  const [password, setPassword] = React.useState("")
  const [pending, setPending] = React.useState(false)

  function handleOpenChange(next: boolean) {
    if (!next) {
      setPassword("")
      onClose()
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    setPending(true)
    try {
      await apiFetch(`/api/v1/users/${user.id}/password`, {
        method: "PATCH",
        body: { password },
      })
      toast.success("رمز بازنشانی شد")
      handleOpenChange(false)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={!!user} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>بازنشانی رمز {user?.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="r-password">رمز جدید</Label>
            <Input
              id="r-password"
              type="password"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">حداقل هشت کاراکتر.</p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال بازنشانی…" : "بازنشانی رمز"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CreateUserDialog({
  open,
  onOpenChange,
  lines,
  providers,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lines: Line[]
  providers: Provider[]
  onCreated: () => void
}) {
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [role, setRole] = React.useState<Role>("secretary")
  const [lineId, setLineId] = React.useState(NO_LINE)
  // ساخت پزشک تا امروز دو مرحله بود: بساز، بعد از دیالوگ جدا ارائه‌دهنده وصل
  // کن. مسیر `POST /users` از اول `providerId` را می‌گرفت، فقط فرم نمی‌فرستاد.
  const [providerId, setProviderId] = React.useState(NO_PROVIDER)
  const [pending, setPending] = React.useState(false)

  // همان قاعدهٔ `LinkProviderDialog`: ارائه‌دهندهٔ همان لاین، یا بی‌لاین
  const providerOptions =
    lineId === NO_LINE ? providers : providers.filter((p) => !p.lineId || p.lineId === lineId)

  function handleOpenChange(next: boolean) {
    onOpenChange(next)
    if (!next) {
      setName("")
      setPhone("")
      setPassword("")
      setRole("secretary")
      setLineId(NO_LINE)
      setProviderId(NO_PROVIDER)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (role === "line" && lineId === NO_LINE) return toast.error("برای پزشک، لاین را انتخاب کنید")
    setPending(true)
    try {
      await apiFetch("/api/v1/users", {
        method: "POST",
        body: {
          name,
          phone,
          password,
          role,
          lineId: lineId === NO_LINE ? null : lineId,
          // فقط نقش درمانگر ارائه‌دهنده دارد؛ منشی و فروش نه
          providerId:
            CLINICAL_ROLES.includes(role) && providerId !== NO_PROVIDER ? providerId : null,
        },
      })
      toast.success("کاربر ساخته شد")
      handleOpenChange(false)
      onCreated()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button>کاربر جدید</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>کاربر جدید</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="u-name">نام</Label>
            <Input id="u-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="u-phone">شماره موبایل (نام کاربری)</Label>
            <Input
              id="u-phone"
              dir="ltr"
              className="text-right"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="u-password">رمز عبور</Label>
            <Input
              id="u-password"
              type="password"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
            <p className="text-xs text-muted-foreground">
              حداقل هشت کاراکتر. بعداً فقط مالک می‌تواند بازنشانی‌اش کند.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="u-role">نقش</Label>
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger id="u-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ROLE_META) as Role[]).map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_META[r].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{ROLE_META[role].desc}</p>
          </div>
          {role === "line" && (
            <div className="space-y-1.5">
              <Label htmlFor="u-line">لاین</Label>
              <Select value={lineId} onValueChange={setLineId}>
                <SelectTrigger id="u-line" className="w-full">
                  <SelectValue placeholder="انتخاب کنید" />
                </SelectTrigger>
                <SelectContent>
                  {/* کاربرِ تازه روی لاینِ بایگانی‌شده هیچ ردیفی نمی‌دید */}
                  {lines
                    .filter((l) => l.active)
                    .map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {CLINICAL_ROLES.includes(role) && (
            <div className="space-y-1.5">
              <Label htmlFor="u-new-provider">ارائه‌دهنده</Label>
              <Select value={providerId} onValueChange={setProviderId}>
                <SelectTrigger id="u-new-provider" className="w-full">
                  <SelectValue placeholder="انتخاب کنید" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PROVIDER}>بدون اتصال</SelectItem>
                  {providerOptions.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} · {p.type}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                کارِ این کاربر زیر نام همین ارائه‌دهنده ثبت می‌شود. بعداً هم از فهرست
                قابل تغییر است.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ساخت…" : "ساخت"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
