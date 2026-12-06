import { requirePageRole } from "@/lib/current-user"
import { CashView } from "./cash-view"

/**
 * صندوق (`8b`). نقش از سرور می‌آید — کلاینت نقش را نمی‌داند و سیم‌کشی‌اش تا
 * عمق درخت ارزش ندارد.
 *
 * گارد **اینجاست، نه در `layout`**: در `app router` رندرِ سگمنت‌ها دستِ `router`
 * است و `redirect` داخل `layout` اجرای `page` را قطع نمی‌کند، پس گاردِ لایه‌ای
 * فقط پوسته را می‌بست. اینجا `await` پیش از هر رندری اجرا می‌شود، یعنی اگر روزی
 * این صفحه خودش داده بخواند، داده هم پشت همان گارد می‌ماند.
 * (گاردِ قطعیِ داده همچنان فهرست نقشِ مسیرهای `API` است؛ این دومین قفل است.)
 */
export default async function CashPage() {
  const user = await requirePageRole("management", "secretary")
  // LAZ-67: desk discount = clinic type; secretary + manager. Refund / custom
  // payment / backfill stay manager-only via `canManageCash`.
  const canDiscount = user.role === "management" || user.role === "secretary"
  const canManageCash = user.role === "management"
  return <CashView canDiscount={canDiscount} canManageCash={canManageCash} />
}
