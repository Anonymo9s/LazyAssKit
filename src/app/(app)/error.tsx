"use client" // مرز خطا باید کامپوننت کلاینتی باشد

// ⚠️ در این نسخهٔ `Next.js` نام `prop` بازیابی **`retry`** است، نه `reset`
// (داک `error.md` همین ریپو). حدس‌زدن از روی نسخه‌های قبلی خطای `type` می‌دهد.
import * as React from "react"

import { DeadEndCard } from "@/components/dead-end-card"

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  React.useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <DeadEndCard
      title="مشکلی پیش آمد"
      detail="این صفحه بالا نیامد. یک‌بار دیگر تلاش کنید؛ اگر باز هم نشد، نشانی خطا را به پشتیبانی بدهید."
    >
      <button
        type="button"
        onClick={retry}
        className="flex min-h-[44px] items-center justify-center rounded-[11px] bg-primary text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/80"
      >
        تلاش دوباره
      </button>
      {/* متن فنی در صورت کاربر نمی‌آید، ولی برای پشتیبانی لازم است */}
      {error.digest && (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer select-none py-[10px]">نشانی خطا</summary>
          <code dir="ltr" className="mt-1 block text-left font-mono">
            {error.digest}
          </code>
        </details>
      )}
    </DeadEndCard>
  )
}
