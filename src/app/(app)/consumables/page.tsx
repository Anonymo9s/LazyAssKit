import { requirePageRole } from "@/lib/current-user"
import { ConsumablesView } from "./consumables-view"

/**
 * انبار (`5a`). گارد به همان دلیلِ `reception/page.tsx` اضافه شد — منو صفحه را
 * از `sales` و `line` پنهان می‌کرد ولی مسیر برایشان باز بود.
 */
export default async function ConsumablesPage() {
  await requirePageRole("management", "secretary")
  return <ConsumablesView />
}
