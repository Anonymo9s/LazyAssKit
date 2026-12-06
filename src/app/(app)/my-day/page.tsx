import { requirePageRole } from "@/lib/current-user"
import { redirect } from "next/navigation"
import { MyDayView } from "./my-day-view"

/**
 * «روزِ من» برای `management` و `line` — همان فهرستی که منو اعلام می‌کند.
 *
 * تا `v1.51` این صفحه هیچ گاردِ سروری نداشت: منو برای منشی پنهانش می‌کرد ولی
 * آدرس مستقیم بازش می‌کرد. داده‌اش از `API` محافظت بود، پس نشتی نداشت — ولی
 * قفلِ دومی که `CONTRACTS` می‌خواهد سرِ جایش نبود.
 */
export default async function MyDayPage() {
  const user = await requirePageRole("management", "line")
  // برای پزشک «امروز» همین صفحه است (v1.76)؛ مدیر از «بیشتر» به آن می‌رسد
  if (user.role === "line") redirect("/flow")
  return <MyDayView />
}
