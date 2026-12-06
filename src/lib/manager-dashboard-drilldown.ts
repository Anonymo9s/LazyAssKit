// Drill-down metrics for the manager dashboard (ticket 09).
import type { UserRole } from "@/lib/session"

/** Same gate as `GET /manager-dashboard` — summary boxes are management-only. */
export const MANAGER_DASHBOARD_ROLES = ["management"] as const satisfies readonly UserRole[]

export const DRILLDOWN_METRICS = [
  "revenue",
  "received",
  "profit",
  "receivables",
  "occupancy",
  "lost",
  "returning",
  "service",
  "provider",
  "packages",
] as const

export type DrilldownMetric = (typeof DRILLDOWN_METRICS)[number]

export function parseDrilldownMetric(raw: string | null): DrilldownMetric | null {
  if (!raw) return null
  return (DRILLDOWN_METRICS as readonly string[]).includes(raw) ? (raw as DrilldownMetric) : null
}

export const DRILLDOWN_TITLES: Record<DrilldownMetric, string> = {
  revenue: "جزئیات درآمد",
  received: "جزئیات دریافتی نقدی صندوق",
  profit: "سود تعهدی (کار انجام‌شده)",
  receivables: "طلب از بیماران",
  occupancy: "نوبت‌های اشغال‌کننده",
  lost: "نوبت‌های لغو و غیبت",
  returning: "مراجع بازگشتی",
  service: "جزئیات خدمت",
  provider: "جزئیات پزشک",
  packages: "فروش دوره‌ها",
}
