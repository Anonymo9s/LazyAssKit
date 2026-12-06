import { requirePageRole } from "@/lib/current-user"
import { redirect } from "next/navigation"

/**
 * پذیرش (`1d`).
 *
 * ⚠️ تا `v1.55` خودِ صفحه `"use client"` بود و هیچ گاردی نداشت: منو آن را از
 * `sales` و `line` پنهان می‌کرد، ولی تایپ‌کردن `/reception` در نوار نشانی
 * برایشان `200` می‌داد. همان دستهٔ باگی که `660b554` برای سه صفحه بست و
 * این‌جا جا ماند. حالا پوستهٔ سرور گارد می‌زند و نما کلاینت می‌ماند.
 *
 * گاردِ قطعیِ داده همچنان فهرست نقشِ مسیرهای `API` است؛ این قفل دوم است.
 */
export default async function ReceptionPage() {
  await requirePageRole("management", "secretary")
  // پذیرش داخل «امروز» ادغام شد (v1.76)؛ مسیر برای لینک‌های ذخیره‌شده زنده است
  redirect("/flow?tab=reception")
}
