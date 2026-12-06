import Link from "next/link"
import { Compass } from "lucide-react"

/**
 * قابِ مشترکِ «به بن‌بست خوردی» — هم برای مسیر ناموجود، هم برای خطای اجرا.
 *
 * چرا هست: تا امروز مسیر ناموجود صفحهٔ پیش‌فرض `Next.js` را می‌داد — انگلیسی،
 * چپ‌چین، بدون برند و بدون هیچ راه بازگشتی. در برنامه‌ای که منشی و پزشک روی
 * گوشی باز می‌کنند، هر تایپ اشتباه یا لینک کهنه کاربر را همان‌جا زمین می‌گذاشت.
 */
export function DeadEndCard({
  title,
  detail,
  children,
}: {
  title: string
  detail: string
  /** اقدام‌های بیشتر، مثل «تلاش دوباره» */
  children?: React.ReactNode
}) {
  return (
    <div className="flex min-h-[60dvh] flex-1 items-center justify-center px-[26px] py-10">
      <div className="w-full max-w-[420px] rounded-2xl border bg-card px-[22px] py-[26px] text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          <Compass className="size-[22px]" strokeWidth={1.5} />
        </span>
        <h1 className="mt-4 font-heading text-[18px] font-medium">{title}</h1>
        <p className="mt-2 text-[12.5px] leading-6 text-muted-foreground">{detail}</p>
        <div className="mt-5 flex flex-col gap-2">
          {children}
          <Link
            href="/"
            className="flex min-h-[44px] items-center justify-center rounded-[11px] border border-primary bg-primary/[0.06] text-[13px] font-medium text-accent-foreground transition-colors hover:bg-primary/[0.14]"
          >
            برگشت به داشبورد
          </Link>
        </div>
      </div>
    </div>
  )
}
