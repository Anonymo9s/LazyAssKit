/**
 * Contract percent scope helpers.
 *
 * LAZ-84: settlement scope is **service line** (`lineId`). Categories remain
 * for display/organization only — kept here for legacy reads/tests.
 */
import { categoryPath, type CategoryNode } from "./service-categories"

/** Null lineId = global (all lines). Non-null must equal the record's line. */
export function lineScopeCovers(
  contractLineId: string | null | undefined,
  recordLineId: string,
): boolean {
  if (contractLineId == null) return true
  return contractLineId === recordLineId
}

/** Line-specific (1) beats global (0). */
export function lineScopeScore(contractLineId: string | null | undefined): number {
  return contractLineId == null ? 0 : 1
}

/**
 * Two percent line scopes overlap when both global, or both name the same line.
 * Global + line-specific do **not** overlap (line wins at settle).
 */
export function lineScopesOverlap(
  aLineId: string | null | undefined,
  bLineId: string | null | undefined,
): boolean {
  const aGlobal = aLineId == null
  const bGlobal = bLineId == null
  if (aGlobal && bGlobal) return true
  if (aGlobal || bGlobal) return false
  return aLineId === bLineId
}

export type ScopedCategory = {
  /** Leaf or node id when structured */
  categoryId: string | null
  /** Flat name (legacy `service_category` / catalog.category) */
  serviceCategory: string | null
}

/** Ancestors + self ids for a category id (root → leaf order). */
export function categoryAncestorIds(
  rows: CategoryNode[],
  categoryId: string | null,
): string[] {
  if (!categoryId) return []
  const byId = new Map(rows.map((r) => [r.id, r]))
  const path: string[] = []
  let cur = byId.get(categoryId)
  const seen = new Set<string>()
  while (cur) {
    if (seen.has(cur.id)) break
    seen.add(cur.id)
    path.unshift(cur.id)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return path
}

/** Depth score: deeper category = higher. Unknown / null = 0 (global). */
export function categoryDepth(
  rows: CategoryNode[],
  scope: ScopedCategory,
): number {
  if (scope.categoryId) return categoryAncestorIds(rows, scope.categoryId).length
  if (scope.serviceCategory) {
    // Flat name: treat as depth 1 unless we can resolve an id by unique name
    const matches = rows.filter((r) => r.name === scope.serviceCategory)
    if (matches.length === 1) return categoryAncestorIds(rows, matches[0].id).length
    return 1
  }
  return 0
}

/**
 * Does contract scope cover this record?
 * - Both null → global (covers all)
 * - Match by categoryId ancestry, or by flat name equality / ancestor name
 */
export function categoryScopeCovers(
  rows: CategoryNode[],
  contract: ScopedCategory,
  record: ScopedCategory,
): boolean {
  const cId = contract.categoryId
  const cName = contract.serviceCategory
  if (!cId && !cName) return true

  if (cId) {
    if (!record.categoryId) {
      // Fall back to name path if record only has flat category text
      if (!record.serviceCategory) return false
      const names = rows.some((r) => r.id === cId)
        ? categoryPath(rows, cId)
        : []
      return names.includes(record.serviceCategory) || record.serviceCategory === cName
    }
    return categoryAncestorIds(rows, record.categoryId).includes(cId)
  }

  // Name-only contract scope
  if (!cName) return true
  if (record.serviceCategory === cName) return true
  if (record.categoryId) {
    return categoryPath(rows, record.categoryId).includes(cName)
  }
  return false
}

/**
 * True when two percent scopes overlap (same node, ancestor/descendant, or both global).
 * Used to reject multi-percent saves.
 *
 * One global (unscoped) + one scoped is **not** an overlap: settlement deepest-wins
 * lets a catch-all (e.g. ProviderG line-G 30%) coexist with a deeper specialty
 * (e.g. زیبایی پزشکی 50%). Two globals still conflict.
 */
export function categoryScopesOverlap(
  rows: CategoryNode[],
  a: ScopedCategory,
  b: ScopedCategory,
): boolean {
  const aGlobal = !a.categoryId && !a.serviceCategory
  const bGlobal = !b.categoryId && !b.serviceCategory
  if (aGlobal && bGlobal) return true
  if (aGlobal || bGlobal) return false

  if (a.categoryId && b.categoryId) {
    const aAnc = categoryAncestorIds(rows, a.categoryId)
    const bAnc = categoryAncestorIds(rows, b.categoryId)
    return aAnc.includes(b.categoryId) || bAnc.includes(a.categoryId)
  }

  // Resolve names to ids when possible
  const resolve = (s: ScopedCategory): string | null => {
    if (s.categoryId) return s.categoryId
    if (!s.serviceCategory) return null
    const hits = rows.filter((r) => r.name === s.serviceCategory)
    return hits.length === 1 ? hits[0].id : null
  }
  const aRes = resolve(a)
  const bRes = resolve(b)
  if (aRes && bRes) {
    return categoryScopesOverlap(
      rows,
      { categoryId: aRes, serviceCategory: a.serviceCategory },
      { categoryId: bRes, serviceCategory: b.serviceCategory },
    )
  }

  // Flat-name fallback: equal names overlap; unequal assumed disjoint
  return Boolean(a.serviceCategory && a.serviceCategory === b.serviceCategory)
}
