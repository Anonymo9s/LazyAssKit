// مسیر ناموجود در کل برنامه. `app/not-found` علاوه بر `notFound()` هر نشانیِ
// بی‌مسیر را هم می‌گیرد (داک `not-found.md` همین نسخه). داخل `layout` ریشه رندر
// می‌شود، پس پوستهٔ اپ و تب‌بار ندارد — دکمهٔ «برگشت به داشبورد» جای آن است.
import { DeadEndCard } from "@/components/dead-end-card"

export default function NotFound() {
  return (
    <DeadEndCard
      title="این صفحه پیدا نشد"
      detail="شاید نشانی اشتباه تایپ شده، یا این مورد پاک شده است."
    />
  )
}
