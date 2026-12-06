import { requirePageRole } from "@/lib/current-user"
import { LeadsView } from "./leads-view"

/**
 * فهرست کاملِ سرنخ‌ها — همان `MARKETING_ROLES` که `/marketing` و مسیرهای `API`
 * با آن بسته‌اند.
 *
 * گارد **اینجاست، نه در `layout`**: `redirect` داخل `layout` اجرای `page` را
 * قطع نمی‌کند (`CONTRACTS v1.21` بند ۷).
 */
export default async function LeadsPage() {
  await requirePageRole("management", "sales")
  return <LeadsView />
}
