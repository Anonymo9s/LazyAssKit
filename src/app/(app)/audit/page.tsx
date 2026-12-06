import { requirePageRole } from "@/lib/current-user"
import { AuditView } from "./audit-view"

/**
 * دفتر حسابرسی فقط برای `management` — همان فهرست نقشِ `GET /audit-logs`.
 * گارد اینجاست نه در `layout` (الگوی مرجع: `manager/page.tsx`).
 */
export default async function AuditPage() {
  await requirePageRole("management")
  return <AuditView />
}
