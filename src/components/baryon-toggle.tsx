"use client"

// کلید حالت `Baryon` (طرح `2b`) — فقط مدیریت و مدیر فروش.
// نقش از سرور می‌آید؛ این کامپوننت خودش چیزی را مجاز نمی‌کند، فقط کلید را نشان می‌دهد.
import Link from "next/link"
import { useTheme } from "next-themes"
import { toast } from "sonner"

import { BARYON_IGNITE_EVENT } from "@/components/baryon-fire"
import { cn } from "@/lib/utils"

export function BaryonToggle() {
  const { theme, setTheme } = useTheme()
  const on = theme === "baryon"
  // قاعدهٔ مالک: `Baryon` فقط از دل تم تیره روشن می‌شود. آتش روی زمینهٔ سفید
  // نه خوانا است نه معنا دارد.
  const ready = on || theme === "dark"

  const toggle = () => {
    if (on) {
      // خاموش‌کردن به همان تم تیره‌ای برمی‌گردد که از آن آمده بود
      setTheme("dark")
      return
    }
    if (!ready) {
      toast.error("برای فعال‌کردن Baryon اول تم تیره را روشن کنید")
      return
    }
    window.dispatchEvent(new Event(BARYON_IGNITE_EVENT))
    setTheme("baryon")
  }

  return (
    <div
      className={cn(
        "rounded-2xl border transition-colors",
        on ? "border-primary/50 bg-primary/10" : ready ? "bg-muted/40" : "bg-muted/40 opacity-60",
      )}
    >
      {/* کل کارت کلیدِ کلیک است، نه فقط آن سوییچ کوچک — هدف انگشت باید بزرگ باشد */}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="حالت Baryon"
        onClick={toggle}
        className="flex w-full items-center justify-between gap-2 p-3.5 text-start"
      >
        <span className="min-w-0">
          <span
            className={cn(
              "block font-mono text-[11.5px] font-semibold tracking-wider",
              on ? "text-accent-foreground" : "text-muted-foreground",
            )}
          >
            BARYON MODE
          </span>
          <span className="mt-1 block text-[10.5px] text-muted-foreground">
            {on ? "فعال — برای خاموش‌کردن بزنید" : ready ? "برای فعال‌شدن بزنید" : "نیازمند تم تیره"}
          </span>
        </span>
        <span
          className={cn(
            "flex h-5 w-9 flex-none rounded-full p-0.5 transition-colors",
            on ? "justify-end bg-primary" : "justify-start bg-input",
          )}
        >
          <span className={cn("size-4 rounded-full", on ? "bg-background" : "bg-card")} />
        </span>
      </button>
      {on && (
        <Link
          href="/baryon"
          className="mx-3.5 mb-3.5 block rounded-lg border border-primary/50 bg-primary/10 py-2 text-center text-[11.5px] font-medium text-accent-foreground transition-colors hover:bg-primary/20"
        >
          هاب نگهبان
        </Link>
      )}
    </div>
  )
}
