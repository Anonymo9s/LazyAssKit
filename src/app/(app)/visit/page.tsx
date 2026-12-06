import { requirePageRole } from "@/lib/current-user"
import { VisitView } from "./visit-view"

/**
 * پنل پزشک حین ویزیت (`4a`).
 *
 * ⚠️ این صفحه **اصلاً در منو نیست**، پس تا `v1.55` هیچ چیزی — نه منو نه
 * گارد — جلوی هیچ نقشی را نمی‌گرفت. تنها راهِ رسیدن به آن «جریان امروز» است،
 * پس همان سه نقش را می‌گیرد. پذیرش عمداً هست: از `v1.49` منشی خدمتی را که
 * پزشک پر نکرده قیمت می‌گذارد.
 */
export default async function VisitPage() {
  await requirePageRole("management", "secretary", "line")
  return <VisitView />
}
