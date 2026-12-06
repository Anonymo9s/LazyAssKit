"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Toaster } from "@/components/ui/sonner"

export default function LoginPage() {
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setPending(true)
    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: form.get("phone"), password: form.get("password") }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        toast.error(body?.error ?? "ورود ناموفق بود؛ دوباره تلاش کنید")
        return
      }
      // فقط صفحهٔ تأییدِ `OAuth` به‌عنوان مقصدِ بعد از ورود پذیرفته می‌شود (همان‌مبدأ، مسیرِ ثابت)
      const next = new URLSearchParams(window.location.search).get("next")
      router.replace(next?.startsWith("/oauth/authorize?") ? next : "/")
      router.refresh()
    } catch {
      toast.error("ارتباط با سرور برقرار نشد")
    } finally {
      setPending(false)
    }
  }

  return (
    // موبایل: بالاچین. کارت وسط‌چین با باز شدن صفحه‌کلید گوشی می‌پرید و
    // فیلد فعال زیر کیبورد می‌رفت.
    <div className="flex flex-1 items-center justify-center p-4 max-md:items-start max-md:pt-[8dvh]">
      <Toaster position="top-center" />
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6">
        {/* همان نشان سایدبار، تا صفحهٔ ورود هم مال همین برنامه به نظر برسد */}
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary font-heading text-base font-semibold text-primary-foreground">
            و
          </div>
          <span className="font-heading text-lg font-semibold">ویشنو</span>
        </div>
        <h1 className="mt-5 font-heading text-xl font-medium">ورود به سامانه</h1>
        <p className="mt-1 text-[12.5px] text-muted-foreground">
          شماره موبایل و رمز عبور خود را وارد کنید
        </p>
        <div className="mt-5">
          {/*
            `method="post"` لازم است حتی با اینکه `onSubmit` هرگز نمی‌گذارد فرم
            واقعاً ارسال شود: `onSubmit` فقط **بعد از هیدراسیون** وجود دارد. هر
            شکست هیدراسیون (چانکِ کهنه بعد از استقرار، خطای `JS` در جزء مشترک،
            افزونهٔ مرورگر) یعنی ارسال پیش‌فرض مرورگر، و پیش‌فرض `GET` است —
            یعنی `‎/login?phone=…&password=…` در تاریخچه، لاگ سرور و `Referer`.
            با `post` بدترین حالت یک درخواست بی‌اثر است، نه رمزِ لو‌رفته.
          */}
          <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone">شماره موبایل</Label>
              <Input
                id="phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                autoComplete="username"
                dir="ltr"
                className="text-right"
                required
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">رمز عبور</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            <Button type="submit" disabled={pending} className="w-full max-md:h-[48px]">
              {pending ? "در حال ورود…" : "ورود"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
