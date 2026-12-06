"use client"

import * as React from "react"
import { toast } from "sonner"
import { apiFetch } from "@/components/fetcher"
import { PageHeader } from "@/components/design-bits"
import { formatJalali } from "@/lib/date"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

type Scope = "magazine" | "reports_ro" | "baryon" | "sms_cron"
type ApiToken = { id: string; name: string; scope: Scope; active: boolean; createdAt: string }

const SCOPE_LABEL: Record<Scope, string> = {
  magazine: "مجله (خواندن و نوشتن مقاله)",
  reports_ro: "گزارش‌ها (فقط‌خواندنی)",
  baryon: "Baryon — دسترسی کامل (هم‌ارز مدیر)",
  sms_cron: "زمان‌بند پیامک — فقط کشیدن پاسخ‌های ورودی، بدون صف و بدون ارسال",
}

export function ApiTokensView() {
  const [tokens, setTokens] = React.useState<ApiToken[]>([])
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [busy, setBusy] = React.useState<string | null>(null)
  // توکن خام فقط یک‌بار از سرور می‌آید — تا کپی نشود از صفحه نمی‌رود
  const [fresh, setFresh] = React.useState<{ name: string; token: string } | null>(null)

  const reload = React.useCallback(() => {
    apiFetch<ApiToken[]>("/api/v1/api-tokens")
      .then(setTokens)
      .catch((e: Error) => toast.error(e.message))
  }, [])

  React.useEffect(() => {
    reload()
  }, [reload])

  const setActive = (token: ApiToken, active: boolean) => {
    setBusy(token.id)
    apiFetch(`/api/v1/api-tokens/${token.id}`, { method: "PATCH", body: { active } })
      .then(() => {
        toast.success(active ? "توکن فعال شد" : "توکن باطل شد")
        reload()
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(null))
  }

  return (
    <div className="flex flex-col">
      <PageHeader title="توکن‌های API">
        <TokenDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          onCreated={(created) => {
            setFresh(created)
            reload()
          }}
        />
      </PageHeader>
      <div className="flex flex-col gap-4 px-[26px] py-5">
      <p className="text-sm text-muted-foreground">
        این توکن‌ها برای سرویس‌های بیرونی‌اند (موتور مجله و دستیار مدیر). مقدار توکن فقط یک‌بار
        هنگام ساخت نمایش داده می‌شود.
      </p>

      {/* توکن تازه: همان ته‌رنگ کهربایی الگوی مشترک، نه رنگ خام تیلویند */}
      {fresh && (
        <div className="flex flex-col gap-2 rounded-xl border border-status-booked/50 bg-status-booked-bg p-4">
          <p className="text-sm font-medium">توکن «{fresh.name}» ساخته شد — همین حالا کپی کنید</p>
          <code dir="ltr" className="break-all rounded-lg bg-background p-2 text-xs">
            {fresh.token}
          </code>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                navigator.clipboard
                  .writeText(fresh.token)
                  .then(() => toast.success("کپی شد"))
                  .catch(() => toast.error("کپی نشد؛ دستی انتخاب کنید"))
              }}
            >
              کپی
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              بستن
            </Button>
          </div>
        </div>
      )}

      {tokens.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">توکنی ساخته نشده است</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          {/* موبایل: هر توکن یک کارت، هر ستون یک سطر برچسب‌دار. قبلاً ستون
              «تاریخ ساخت» فقط «تار» و «۸» دیده می‌شد */}
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">نام</TableHead>
                <TableHead className="text-right">دسترسی</TableHead>
                <TableHead className="text-right">تاریخ ساخت</TableHead>
                <TableHead className="text-right">وضعیت</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokens.map((token) => (
                <TableRow key={token.id}>
                  <TableCell data-label="نام" className="max-md:font-medium">
                    {token.name}
                  </TableCell>
                  <TableCell data-label="دسترسی" className="text-sm text-muted-foreground">
                    {SCOPE_LABEL[token.scope]}
                  </TableCell>
                  <TableCell data-label="تاریخ ساخت">{formatJalali(token.createdAt)}</TableCell>
                  <TableCell data-label="وضعیت">{token.active ? "فعال" : "باطل"}</TableCell>
                  <TableCell className="max-md:justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy === token.id}
                      onClick={() => setActive(token, !token.active)}
                    >
                      {token.active ? "ابطال" : "فعال‌سازی"}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      </div>
    </div>
  )
}

function TokenDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (created: { name: string; token: string }) => void
}) {
  const [name, setName] = React.useState("")
  const [scope, setScope] = React.useState<Scope>("magazine")
  const [pending, setPending] = React.useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    try {
      const created = await apiFetch<ApiToken & { token: string }>("/api/v1/api-tokens", {
        method: "POST",
        body: { name, scope },
      })
      onCreated({ name: created.name, token: created.token })
      onOpenChange(false)
      setName("")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>توکن جدید</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>توکن جدید</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="token-name">نام</Label>
            <Input
              id="token-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثلاً موتور مجله"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="token-scope">دسترسی</Label>
            <Select value={scope} onValueChange={(v) => setScope(v as Scope)}>
              <SelectTrigger id="token-scope" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="magazine">{SCOPE_LABEL.magazine}</SelectItem>
                <SelectItem value="reports_ro">{SCOPE_LABEL.reports_ro}</SelectItem>
                <SelectItem value="sms_cron">{SCOPE_LABEL.sms_cron}</SelectItem>
                <SelectItem value="baryon">{SCOPE_LABEL.baryon}</SelectItem>
              </SelectContent>
            </Select>
            {scope === "baryon" && (
              <p className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive">
                این توکن به همهٔ داده‌ها — از جمله پرونده و پول — دسترسی خواندن و نوشتن دارد و
                هم‌ارز رمز مدیر است. فقط به دستیار خودت بده و در مرورگر نگذارش.
              </p>
            )}
            {scope === "reports_ro" && (
              <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
                فقط گزارش‌های جمع: درآمد، اشغال، پیگیری، بیماران و تسویه. پروندهٔ تکی،
                صندوق و ارسال پیامک با این توکن باز نمی‌شود.
              </p>
            )}
            {scope === "sms_cron" && (
              <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
                فقط کشیدن پاسخ‌های پیامکی دریافتی را باز می‌کند. صف یادآوری، صف پیگیری
                و ارسال با این توکن ممکن نیست. به پرونده و پول هم دسترسی ندارد.
              </p>
            )}
          </div>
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
