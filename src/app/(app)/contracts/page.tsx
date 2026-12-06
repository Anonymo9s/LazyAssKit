import { requirePageRole } from "@/lib/current-user"
import { ContractsView } from "./contracts-view"

/**
 * قراردادهای ارائه‌دهنده — همان فهرست نقشِ `GET/POST /api/v1/contracts`.
 *
 * گارد **اینجاست، نه در `layout`**: `redirect` داخل `layout` اجرای `page` را
 * قطع نمی‌کند (`CONTRACTS v1.21` بند ۷).
 *
 * بدون این، منشی و لاین با تایپِ نشانی صفحه را باز می‌کردند و دو `toast`ِ
 * `403` بعلاوهٔ حالتِ خالیِ **دروغ** («قراردادی ثبت نشده است») می‌گرفتند.
 */
export default async function ContractsPage() {
  await requirePageRole("management", "sales")
  return <ContractsView />
}
