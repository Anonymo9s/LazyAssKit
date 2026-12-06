import { requirePageRole } from "@/lib/current-user"
import { PackagesView } from "./packages-view"

/**
 * کاتالوگ دوره‌ها. گارد به همان دلیلِ `reception/page.tsx` — منو صفحه را از
 * `line` پنهان می‌کرد ولی مسیر برایش باز بود.
 */
export default async function PackagesPage() {
  await requirePageRole("management", "secretary", "sales")
  return <PackagesView />
}
