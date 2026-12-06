/**
 * Helpers for service categories.
 * From v2.08 categories are flat and line-scoped (`lineId`); nesting is rejected
 * by the API. Tree helpers remain for settlement/picker compatibility with any
 * leftover parent links until the prepare script clears them.
 */

export type CategoryNode = {
  id: string
  parentId: string | null
  /** Owning line — required for new rows; may be null until prepare backfill */
  lineId: string | null
  name: string
  sortOrder: number
}

export type CategoryTreeNode = CategoryNode & { children: CategoryTreeNode[] }

/** Flat model: only roots (depth 0). Kept for API rejection messages. */
export const MAX_CATEGORY_DEPTH = 0

/** Categories for one line, sorted. Ignores rows with a different/non-null line. */
export function categoriesForLine(
  rows: CategoryNode[],
  lineId: string,
): CategoryNode[] {
  return rows
    .filter((r) => r.lineId === lineId && r.parentId === null)
    .slice()
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "fa") || a.id.localeCompare(b.id),
    )
}

/** Build a forest sorted by sortOrder then name (fa). */
export function buildCategoryTree(rows: CategoryNode[]): CategoryTreeNode[] {
  const byParent = new Map<string | null, CategoryNode[]>()
  for (const row of rows) {
    const key = row.parentId
    const list = byParent.get(key) ?? []
    list.push(row)
    byParent.set(key, list)
  }
  const sortFa = (a: CategoryNode, b: CategoryNode) =>
    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "fa") || a.id.localeCompare(b.id)

  function walk(parentId: string | null): CategoryTreeNode[] {
    const kids = (byParent.get(parentId) ?? []).slice().sort(sortFa)
    return kids.map((k) => ({ ...k, children: walk(k.id) }))
  }
  return walk(null)
}

/** Depth of a node (root = 0). Unknown id → -1. */
export function categoryDepth(rows: CategoryNode[], categoryId: string): number {
  const byId = new Map(rows.map((r) => [r.id, r]))
  let cur = byId.get(categoryId)
  if (!cur) return -1
  let depth = 0
  const seen = new Set<string>()
  while (cur.parentId) {
    if (seen.has(cur.id)) return -1
    seen.add(cur.id)
    const parent = byId.get(cur.parentId)
    if (!parent) return -1
    depth += 1
    cur = parent
  }
  return depth
}

/**
 * Height of the subtree rooted at `categoryId` (leaf = 0).
 * Unknown id → -1.
 */
export function subtreeHeight(rows: CategoryNode[], categoryId: string): number {
  const byParent = new Map<string | null, string[]>()
  for (const row of rows) {
    const list = byParent.get(row.parentId) ?? []
    list.push(row.id)
    byParent.set(row.parentId, list)
  }
  if (!rows.some((r) => r.id === categoryId)) return -1
  function height(id: string): number {
    const kids = byParent.get(id) ?? []
    if (kids.length === 0) return 0
    return 1 + Math.max(...kids.map(height))
  }
  return height(categoryId)
}

/**
 * Would placing `nodeId` under `newParentId` exceed `maxDepth` (inclusive)?
 * Flat model (`MAX_CATEGORY_DEPTH = 0`): any non-null parent exceeds.
 */
export function wouldExceedMaxDepth(
  rows: CategoryNode[],
  nodeId: string | null,
  newParentId: string | null,
  maxDepth: number = MAX_CATEGORY_DEPTH,
): boolean {
  const parentDepth = newParentId === null ? -1 : categoryDepth(rows, newParentId)
  if (newParentId !== null && parentDepth < 0) return true
  const newDepth = parentDepth + 1
  const height = nodeId === null ? 0 : subtreeHeight(rows, nodeId)
  if (nodeId !== null && height < 0) return true
  return newDepth + height > maxDepth
}

/**
 * Recompute contiguous sortOrder for siblings on the same line (flat).
 * `parentId` is ignored for membership when `lineId` is provided — uses line scope.
 */
export function reorderSiblingSortOrders(
  rows: CategoryNode[],
  parentId: string | null,
  movedId: string,
  toIndex: number,
  lineId?: string | null,
): { id: string; sortOrder: number }[] {
  const siblings = rows
    .filter((r) => {
      if (r.id === movedId) return false
      if (lineId !== undefined) return r.lineId === lineId && r.parentId === null
      return r.parentId === parentId
    })
    .slice()
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "fa") || a.id.localeCompare(b.id),
    )
  const clamped = Math.max(0, Math.min(toIndex, siblings.length))
  const next = [...siblings.slice(0, clamped), { id: movedId } as CategoryNode, ...siblings.slice(clamped)]
  const patches: { id: string; sortOrder: number }[] = []
  next.forEach((row, i) => {
    const prev = rows.find((r) => r.id === row.id)
    if (!prev || prev.sortOrder !== i) {
      patches.push({ id: row.id, sortOrder: i })
    }
  })
  return patches
}

/** All descendant ids of `rootId` (not including root). Empty if unknown. */
export function descendantIds(rows: CategoryNode[], rootId: string): Set<string> {
  const byParent = new Map<string | null, string[]>()
  for (const row of rows) {
    const list = byParent.get(row.parentId) ?? []
    list.push(row.id)
    byParent.set(row.parentId, list)
  }
  const out = new Set<string>()
  const stack = [...(byParent.get(rootId) ?? [])]
  while (stack.length) {
    const id = stack.pop()!
    if (out.has(id)) continue
    out.add(id)
    for (const child of byParent.get(id) ?? []) stack.push(child)
  }
  return out
}

/**
 * Would placing `nodeId` under `newParentId` create a cycle?
 * `newParentId === null` is always safe. Unknown ids are treated as cycles.
 */
export function wouldCreateCycle(
  rows: CategoryNode[],
  nodeId: string,
  newParentId: string | null,
): boolean {
  if (newParentId === null) return false
  if (newParentId === nodeId) return true
  const byId = new Map(rows.map((r) => [r.id, r]))
  if (!byId.has(nodeId) || !byId.has(newParentId)) return true
  return descendantIds(rows, nodeId).has(newParentId)
}

/** Self + all descendants — for filtering services under a category chip. */
export function categorySubtreeIds(rows: CategoryNode[], categoryId: string): Set<string> {
  const set = descendantIds(rows, categoryId)
  set.add(categoryId)
  return set
}

/** Breadcrumb names from root → leaf for display. */
export function categoryPath(rows: CategoryNode[], categoryId: string | null): string[] {
  if (!categoryId) return []
  const byId = new Map(rows.map((r) => [r.id, r]))
  const path: string[] = []
  let cur: CategoryNode | undefined = byId.get(categoryId)
  const seen = new Set<string>()
  while (cur) {
    if (seen.has(cur.id)) break
    seen.add(cur.id)
    path.unshift(cur.name)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return path
}
