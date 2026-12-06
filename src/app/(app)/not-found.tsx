// `notFound()` داخل مسیرهای برنامه (مثل پروندهٔ پاک‌شده) اینجا می‌افتد، نه در
// `app/not-found` ریشه — پس اینجا پوستهٔ اپ و تب‌بار سر جایشان می‌مانند و
// کاربر بدون زدن دکمه هم راه بیرون دارد.
import { DeadEndCard } from "@/components/dead-end-card"

export default function AppNotFound() {
  return (
    <DeadEndCard
      title="این مورد پیدا نشد"
      detail="شاید پاک شده باشد، یا دسترسی شما به آن بسته شده است."
    />
  )
}
