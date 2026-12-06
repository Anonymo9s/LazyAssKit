import { requirePageRole } from "@/lib/current-user"
import { SettlementsView } from "./settlements-view"

/**
 * تسویهٔ ماهانه — همان فهرست نقشِ `GET /api/v1/settlements/[period]`.
 *
 * گارد **اینجاست، نه در `layout`**: `redirect` داخل `layout` اجرای `page` را
 * قطع نمی‌کند (`CONTRACTS v1.21` بند ۷).
 *
 * بدون این، منشی و لاین صفحه را با تایپِ نشانی باز می‌کردند و «در این دوره
 * چیزی برای تسویه نیست» می‌دیدند، درحالی‌که مالک در همان لحظه شش ردیف داشت.
 */
export default async function SettlementsPage() {
  await requirePageRole("management", "sales")
  return <SettlementsView />
}
