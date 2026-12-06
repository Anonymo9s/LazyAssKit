// Shared window parsing for manager-dashboard and its drill-down routes.
import { tehranIsoDate, tehranMidnight } from "@/lib/date"
import { reportWindow } from "@/lib/report"

const ALLOWED_DAYS = [7, 30, 90] as const

export type ManagerDashboardWindow =
  | { ok: true; from: Date; to: Date; days: number }
  | { ok: false; error: string }

/**
 * Same window rules as `GET /manager-dashboard`:
 * - `from`/`to` (inclusive Gregorian days, Tehran midnight, half-open result)
 * - or `days=7|30|90` ending at tomorrow’s Tehran midnight
 */
export function parseManagerDashboardWindow(params: URLSearchParams): ManagerDashboardWindow {
  if (params.get("from") || params.get("to")) {
    const window = reportWindow(params.get("from"), params.get("to"))
    if (!window.ok) return window
    const days = Math.round((window.to.getTime() - window.from.getTime()) / 86_400_000)
    return { ok: true, from: window.from, to: window.to, days }
  }
  const raw = Number(params.get("days") ?? 7)
  if (!(ALLOWED_DAYS as readonly number[]).includes(raw)) {
    return { ok: false, error: "بازه فقط ۷ یا ۳۰ یا ۹۰ روز است" }
  }
  const to = tehranMidnight(tehranIsoDate(new Date()))
  to.setUTCDate(to.getUTCDate() + 1)
  const from = new Date(to.getTime() - raw * 86_400_000)
  return { ok: true, from, to, days: raw }
}

/** Inclusive Gregorian `YYYY-MM-DD` for the last day of a half-open `[from, to)` window. */
export function inclusiveToIso(toExclusive: Date): string {
  return tehranIsoDate(new Date(toExclusive.getTime() - 1))
}
