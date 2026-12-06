import { redirect } from "next/navigation"

import { currentUser } from "@/lib/current-user"
import { officeConfig } from "@/lib/office-sso"
import { OfficeView } from "./office-view"

/**
 * «دفتر هوشمند» (Owner's Office) — فقط **مالک سیستم**.
 *
 * گارد این‌جاست نه در `layout` (همان درس `api-tokens/page.tsx` در `v1.51`).
 * دفتر روی مبدأ جداست و داخل `iframe` می‌آید؛ ورودش با کد یک‌بارمصرفِ
 * `POST /api/v1/office/sso` انجام می‌شود که فقط همین مالک می‌تواند بگیرد.
 * وقتی `OFFICE_ORIGIN` تنظیم نیست، آیتم منو پنهان است و این صفحه فقط پیام
 * «وصل نیست» می‌دهد — نه لینک مرده، نه خطای ۵۰۰.
 */
export default async function OfficePage() {
  const user = await currentUser()
  if (!user.owner) redirect("/")
  const cfg = officeConfig()
  // دفتر به یک کاربر مشخص قفل است؛ مالکِ دیگر (مستأجر دیگر) همان «وصل نیست» را می‌بیند
  const connected = cfg !== null && cfg.ownerUid === user.id
  return <OfficeView origin={connected ? cfg.origin : null} />
}
