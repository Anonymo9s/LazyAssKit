"use client"

import * as React from "react"
import { ExternalLink, RefreshCw } from "lucide-react"

import { apiFetch } from "@/components/fetcher"
import { Button } from "@/components/ui/button"

type Handoff = { url: string; code: string }

/**
 * پوستهٔ دفتر: یک `iframe` تمام‌قد که با فرم `POST` (نه `query`) کد ورود را به
 * مبدأ دفتر می‌دهد. دفتر کد را می‌سوزاند، کوکیِ خودش را می‌گذارد و به صفحهٔ
 * اصلی‌اش می‌رود. زیردامنهٔ هم‌سایت یعنی کوکی `SameSite=Strict` دفتر داخل
 * `iframe` هم می‌رود؛ اگر مرورگری قاب را نپذیرفت، «پنجرهٔ جدید» همان کار را
 * سطح‌بالا انجام می‌دهد.
 *
 * رابط دفتر انگلیسی و چپ‌به‌راست است (قرارداد خودِ آن پروژه)؛ `dir="ltr"` روی
 * قاب فقط ظاهر پوستهٔ ما را با آن هماهنگ می‌کند.
 */
export function OfficeView({ origin }: { origin: string | null }) {
  const formRef = React.useRef<HTMLFormElement>(null)
  const [handoff, setHandoff] = React.useState<Handoff | null>(null)
  const [target, setTarget] = React.useState<"office-frame" | "_blank">("office-frame")
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const start = React.useCallback(async (where: "office-frame" | "_blank") => {
    setBusy(true)
    setError(null)
    try {
      const next = await apiFetch<Handoff>("/api/v1/office/sso", { method: "POST" })
      setTarget(where)
      setHandoff(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : "ورود به دفتر انجام نشد")
    } finally {
      setBusy(false)
    }
  }, [])

  // کد فقط ۶۰ ثانیه اعتبار دارد: به‌محض رسیدن، فرم همان لحظه فرستاده می‌شود
  React.useEffect(() => {
    if (handoff) formRef.current?.submit()
  }, [handoff])

  // ورود خودکار در اولین نمایش؛ `setState` داخل تایمر، نه همگام در بدنهٔ `effect` (قاعدهٔ lint)
  React.useEffect(() => {
    if (!origin) return
    const t = window.setTimeout(() => void start("office-frame"), 0)
    return () => window.clearTimeout(t)
  }, [origin, start])

  if (!origin) {
    return (
      <section className="mx-auto max-w-lg space-y-3 p-6 text-sm">
        <h1 className="font-heading text-lg font-semibold">دفتر هوشمند</h1>
        <p className="text-muted-foreground">
          دفتر هوشمند در این استقرار وصل نیست. مالک باید <code dir="ltr">OFFICE_ORIGIN</code> و{" "}
          <code dir="ltr">OFFICE_SSO_SECRET</code> را در محیط سرور تنظیم کند.
        </p>
      </section>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <h1 className="me-auto font-heading text-[15px] font-semibold">دفتر هوشمند</h1>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => start("office-frame")}>
          <RefreshCw className="size-4" aria-hidden="true" />
          ورود دوباره
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => start("_blank")}>
          <ExternalLink className="size-4" aria-hidden="true" />
          پنجرهٔ جدید
        </Button>
      </header>
      {/* فرم پنهان: کد در بدنهٔ `POST` می‌رود، نه در نشانی */}
      <form ref={formRef} method="post" action={handoff?.url ?? origin} target={target} className="hidden" aria-hidden="true">
        <input type="hidden" name="code" value={handoff?.code ?? ""} readOnly />
      </form>
      <iframe
        name="office-frame"
        title="دفتر هوشمند"
        dir="ltr"
        className="min-h-0 flex-1 w-full border-0 bg-background"
        allow="clipboard-read; clipboard-write"
        referrerPolicy="strict-origin"
      />
    </div>
  )
}
