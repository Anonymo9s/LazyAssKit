"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function ConsentView({ ownerName }: { ownerName: string }) {
  const params = useSearchParams()
  const router = useRouter()
  const clientId = params.get("client_id") ?? ""
  const redirectUri = params.get("redirect_uri") ?? ""
  const codeChallenge = params.get("code_challenge") ?? ""
  const state = params.get("state") ?? undefined
  const [password, setPassword] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const problem =
    params.get("response_type") !== "code"
      ? "نوع درخواست پشتیبانی نمی‌شود"
      : params.get("code_challenge_method") !== "S256"
        ? "این اتصال PKCE معتبر ندارد"
        : !clientId || !redirectUri || !codeChallenge
          ? "درخواست اتصال ناقص است"
          : null

  let host = ""
  try {
    host = new URL(redirectUri).hostname
  } catch {
    // `problem` یا سرور ردش می‌کند
  }

  async function approve() {
    setPending(true)
    setError(null)
    try {
      const { redirect } = await apiFetch<{ redirect: string }>("/api/v1/oauth/approve", {
        method: "POST",
        body: { clientId, redirectUri, codeChallenge, state, password },
      })
      window.location.assign(redirect)
    } catch (e) {
      setError((e as Error).message)
      setPending(false)
    }
  }

  if (problem) return <p className="text-sm text-destructive">{problem}</p>

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[16px] font-medium">اتصال ChatGPT به ویشنو</h1>
      <p className="text-[13px] leading-6 text-secondary-foreground">
        {ownerName} عزیز، با تأیید این صفحه یک دستیار بیرونی (<span dir="ltr">{host}</span>) به دادهٔ کلینیک دسترسی
        می‌گیرد:
      </p>
      <ul className="list-disc space-y-1 pe-5 text-[12.5px] leading-6 text-secondary-foreground">
        <li>خواندن پرونده‌ها، نوبت‌ها، خدمات، صندوق و گزارش‌ها — شامل نام و شمارهٔ بیماران.</li>
        <li>ثبت و تغییر نوبت، خدمت، پرداخت و پیگیری، در سطح «مدیریت».</li>
        <li>بسته می‌ماند: کاربران، توکن‌ها، ارسال پیامک، بستن تسویه، قرارداد، تخفیف و استرداد صندوق.</li>
        <li>هر تغییر در «حسابرسی» بدون نام کاربر ثبت می‌شود و از کار انسان جداست.</li>
      </ul>
      <p className="rounded-xl bg-muted px-3 py-2.5 text-[12px] leading-6 text-muted-foreground">
        دادهٔ خوانده‌شده به سرورهای OpenAI می‌رود. برای قطع اتصال، توکن «ChatGPT MCP» را در «توکن‌های API» غیرفعال
        کنید.
      </p>
      <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[12px] leading-6 text-destructive">
        فقط وقتی تأیید کنید که همین حالا خودتان در ChatGPTِ خودتان دکمهٔ اتصال را زده‌اید. اگر این صفحه از لینکی که
        کسی فرستاده باز شده، ببندیدش.
      </p>
      <div className="grid gap-2">
        <Label htmlFor="oauth-password">رمز عبور شما</Label>
        <Input
          id="oauth-password"
          type="password"
          dir="ltr"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {error && <p className="text-[12.5px] text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={() => router.push("/")}>
          انصراف
        </Button>
        <Button disabled={pending || !password} onClick={approve}>
          {pending ? "در حال اتصال…" : "اجازه می‌دهم"}
        </Button>
      </div>
    </div>
  )
}
