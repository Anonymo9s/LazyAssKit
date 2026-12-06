import { requirePageRole } from "@/lib/current-user"
import { SettingsView } from "./settings-view"

/**
 * تنظیمات کلینیک فقط برای `management` — همان فهرست نقشِ `GET/PATCH
 * /api/v1/tenant-settings`. گارد اینجاست نه در `layout`، به همان دلیلِ
 * `manager/page.tsx`.
 */
export default async function SettingsPage() {
  await requirePageRole("management")
  return <SettingsView />
}
