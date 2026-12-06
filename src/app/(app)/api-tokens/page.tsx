import { redirect } from "next/navigation"

import { currentUser } from "@/lib/current-user"
import { ApiTokensView } from "./api-tokens-view"

/**
 * «توکن‌های API» فقط برای **مالک سیستم**.
 *
 * ⚠️ گارد از `layout.tsx` به این‌جا آمد (`v1.51`). `redirect` داخل `layout`
 * اجرای `page` را قطع نمی‌کند، پس آن گارد فقط پوسته را می‌بست و خودِ صفحه
 * برای هر کاربر واردشده رندر می‌شد — همان چیزی که کامنت `marketing/page.tsx`
 * از قبل هشدارش را داده بود ولی این دو صفحه هیچ‌وقت اصلاح نشدند.
 *
 * `owner` است نه `role`: مدیرِ غیرمالک هم نباید کاربر و توکن بسازد
 * (`CONTRACTS` §۲).
 */
export default async function ApiTokensPage() {
  const user = await currentUser()
  if (!user.owner) redirect("/")
  return <ApiTokensView />
}
