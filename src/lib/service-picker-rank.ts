/**
 * Rank services for the unified picker: recent + most-used on top, then name.
 */

import { persianIncludes } from "@/lib/persian-search"

export type RankableService = {
  id: string
  name: string
  categoryId?: string | null
  category?: string | null
  usageCount?: number | null
  /** Optional Latin/Persian acronyms or aliases matched in search */
  aliases?: string[] | null
}

const RECENT_KEY = "vishnu:recent-services"
const RECENT_CAP = 12

export function readRecentServiceIds(storageKey = RECENT_KEY): string[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === "string").slice(0, RECENT_CAP)
  } catch {
    return []
  }
}

export function rememberRecentService(id: string, storageKey = RECENT_KEY): void {
  if (typeof window === "undefined") return
  const prev = readRecentServiceIds(storageKey).filter((x) => x !== id)
  const next = [id, ...prev].slice(0, RECENT_CAP)
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next))
  } catch {
    /* quota / private mode — ranking still works without persistence */
  }
}

export function filterServicesByQuery<T extends RankableService>(services: T[], query: string): T[] {
  if (!query.trim()) return services
  return services.filter((s) => {
    if (persianIncludes(s.name, query)) return true
    if (s.category && persianIncludes(s.category, query)) return true
    if (s.aliases?.some((a) => persianIncludes(a, query))) return true
    return false
  })
}

export function filterServicesByCategory<T extends RankableService>(
  services: T[],
  categoryId: string | null,
  subtreeIds: Set<string> | null,
): T[] {
  if (!categoryId || !subtreeIds) return services
  return services.filter((s) => s.categoryId && subtreeIds.has(s.categoryId))
}

/**
 * Sort for picker lists. Recent ids (first = newest) beat usageCount, then fa name.
 */
export function rankServicesForPicker<T extends RankableService>(
  services: T[],
  recentIds: string[],
): T[] {
  const recentIndex = new Map(recentIds.map((id, i) => [id, i]))
  return services.slice().sort((a, b) => {
    const ra = recentIndex.has(a.id) ? recentIndex.get(a.id)! : Infinity
    const rb = recentIndex.has(b.id) ? recentIndex.get(b.id)! : Infinity
    if (ra !== rb) return ra - rb
    const ua = a.usageCount ?? 0
    const ub = b.usageCount ?? 0
    if (ua !== ub) return ub - ua
    return a.name.localeCompare(b.name, "fa") || a.id.localeCompare(b.id)
  })
}
