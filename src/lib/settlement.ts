// موتور تسویه ماهانه — تابع خالص، بدون دیتابیس، تست‌پذیر.
//
// LAZ-67 (Owner redesign):
//   • Optional RENT (once/month) + one+ PERCENT (sales_pct | profit_pct)
//   • Stored rate = CLINIC share
//   • Shared discount first (from % base); clinic discount from clinic share only
//   • SALES: % on (sale − shared); materials NOT in % base; clinic bears materials
//   • PROFIT: period pool on (sale − shared − materials); then %; clinic disc from clinic cut
//   • ownsClients → exempt clinic % on own clients for ALL percent contracts (rent only)
//   • Percent scope by **service line** (LAZ-84); categories ignored in settlement
//   • Line-specific beats global; sibling line scopes must not overlap
//
// Legacy rule_type labels still accepted and mapped (fixed_rent→rent, …).
import { format as formatJalaliRaw } from "date-fns-jalali"
import { parseJalali, toIsoDateOnly } from "./date"
import { lineScopeCovers, lineScopeScore } from "./contract-scope"
import type { CategoryNode } from "./service-categories"

export type ContractRuleType =
  | "rent"
  | "sales_pct"
  | "profit_pct"
  // legacy (mapped)
  | "fixed_rent"
  | "service_pct"
  | "referral_pct"
  | "profit_split_after_cost"
  | "rent_plus_referral_pct"

export type SettlementContract = {
  id?: string
  providerId: string
  ruleType: ContractRuleType
  rate: number
  /** Legacy rent_plus only — prefer `rate` on `rent` */
  rentAmount?: number | null
  /** Legacy — ignored by settlement (LAZ-84 line scope) */
  serviceCategory: string | null
  /** Legacy — ignored by settlement (LAZ-84 line scope) */
  categoryId?: string | null
  /** Percent scope by service line; null = all lines */
  lineId?: string | null
  locationContext: string | null
  effectiveFrom: Date
  effectiveTo: Date | null
}

export type SettlementRecord = {
  id: string
  providerId: string | null
  lineId: string
  patientOriginLineId: string | null
  serviceCategory: string | null
  /** Nested category id when known (#29) */
  categoryId?: string | null
  locationContext: string | null
  performedAt: Date
  amount: number
  /**
   * Legacy total. If shared/clinic parts omitted, treated as clinic-only
   * (sales-% historical behaviour) unless caller sets the parts.
   */
  discount: number
  discountShared?: number
  discountClinic?: number
  consumableCost: number
  deskDiscount?: number
}

export type ExemptReason = "own_client" | "pure_rent"

export type ExemptRecord = {
  recordId: string
  reason: ExemptReason
  net: number
  consumableCost: number
  deskDiscount: number
}

export type SettlementExempt = {
  records: ExemptRecord[]
  totalNet: number
  totalConsumableCost: number
  totalDeskDiscount: number
}

export type ProviderSettlement = {
  providerId: string | null
  gross: number
  consumableCost: number
  /**
   * Clinic share after clinic discount, **before** materials for SALES
   * (Owner “clinic share”). For PROFIT, materials already left the base.
   */
  clinicShare: number
  /** clinicShare − materials on SALES paths; equals clinicShare on PROFIT */
  clinicNetAfterMaterials: number
  providerShare: number
  referralCommission: number
  detail: {
    lines: Array<Record<string, unknown>>
    exempt: SettlementExempt
    noContractRecordIds: string[]
    noContractCount: number
  }
}

export const emptyExempt = (): SettlementExempt => ({
  records: [],
  totalNet: 0,
  totalConsumableCost: 0,
  totalDeskDiscount: 0,
})

/** Normalize legacy enum → LAZ-67 vocabulary */
export function normalizeRuleType(
  ruleType: ContractRuleType,
): "rent" | "sales_pct" | "profit_pct" | "referral_pct" | "rent_plus_referral_pct" {
  switch (ruleType) {
    case "fixed_rent":
    case "rent":
      return "rent"
    case "service_pct":
    case "sales_pct":
      return "sales_pct"
    case "profit_split_after_cost":
    case "profit_pct":
      return "profit_pct"
    case "rent_plus_referral_pct":
      return "rent_plus_referral_pct"
    default:
      return "referral_pct"
  }
}

export function isRentRule(ruleType: ContractRuleType): boolean {
  const n = normalizeRuleType(ruleType)
  return n === "rent" || n === "rent_plus_referral_pct"
}

export function isPercentRule(ruleType: ContractRuleType): boolean {
  const n = normalizeRuleType(ruleType)
  return n === "sales_pct" || n === "profit_pct" || n === "rent_plus_referral_pct"
}

export function discountParts(rec: SettlementRecord): { shared: number; clinic: number } {
  if (rec.discountShared !== undefined || rec.discountClinic !== undefined) {
    return {
      shared: rec.discountShared ?? 0,
      clinic: rec.discountClinic ?? 0,
    }
  }
  // Legacy single discount → clinic type (sales-% historical)
  return { shared: 0, clinic: rec.discount }
}

/**
 * Identity on non-exempt remainder.
 * SALES: providerShare + clinicShare ≈ amount − shared (materials separate);
 * money residual uses clinicNetAfterMaterials.
 */
export function clinicShareIdentity(s: ProviderSettlement): {
  left: number
  right: number
  holds: boolean
} {
  const ex = s.detail.exempt ?? emptyExempt()
  const rent = (s.detail.lines ?? [])
    .filter((l) => l.type === "fixed_rent" || l.type === "rent")
    .reduce((sum, l) => sum + (typeof l.amount === "number" ? l.amount : 0), 0)
  // Non-exempt: provider + clinicNetAfterMaterials + materials ≈ gross − exempt nets
  const left =
    s.providerShare -
    ex.totalNet +
    (s.clinicNetAfterMaterials + ex.totalDeskDiscount - rent) +
    (s.consumableCost - ex.totalConsumableCost)
  const right = s.gross - (ex.totalNet - ex.totalDeskDiscount)
  return { left, right, holds: left === right }
}

const NO_CONTRACT_ID_CAP = 100

export function finalSettlement(s: {
  providerShare: number
  detail: { lines?: Array<Record<string, unknown>> }
  adjustments?: number
}): number {
  const rent = (s.detail.lines ?? [])
    .filter((l) => l.type === "fixed_rent" || l.type === "rent")
    .reduce((sum, l) => sum + (typeof l.amount === "number" ? l.amount : 0), 0)
  return rent - s.providerShare - (s.adjustments ?? 0)
}

const activeAt = (c: SettlementContract, at: Date) =>
  c.effectiveFrom.getTime() <= at.getTime() && (!c.effectiveTo || at.getTime() < c.effectiveTo.getTime())

const newer = (a: SettlementContract, b: SettlementContract) =>
  a.effectiveFrom.getTime() !== b.effectiveFrom.getTime()
    ? a.effectiveFrom.getTime() > b.effectiveFrom.getTime()
    : (a.id ?? "") > (b.id ?? "")

const pct = (base: number, rate: number) => Math.round((base * rate) / 100)

/**
 * Pick the matching percent contract: line-specific beats global; then
 * location specificity; then newer effectiveFrom.
 * Categories have no settlement effect (LAZ-84).
 */
export function pickServiceContract(
  contracts: SettlementContract[],
  rec: SettlementRecord,
  _categoryTree: CategoryNode[] = [],
): SettlementContract | null {
  let best: SettlementContract | null = null
  let bestScore = -1
  for (const c of contracts) {
    if (c.providerId !== rec.providerId) continue
    if (!isPercentRule(c.ruleType)) continue
    if (!activeAt(c, rec.performedAt)) continue
    if (!lineScopeCovers(c.lineId, rec.lineId)) continue
    if (c.locationContext !== null && c.locationContext !== rec.locationContext) continue
    const score = lineScopeScore(c.lineId) * 10 + (c.locationContext !== null ? 1 : 0)
    if (score > bestScore || (score === bestScore && best !== null && newer(c, best))) {
      best = c
      bestScore = score
    }
  }
  return best
}

const DEFERRED_PACKAGE_METHODS = new Set<string>(["cheque", "credit"])

export function packageSettlementAt(row: {
  method: string
  kind?: string
  createdAt: Date
  dueDate: string | null
}): Date | null {
  if (row.kind === "refund" || !DEFERRED_PACKAGE_METHODS.has(row.method)) return row.createdAt
  if (!row.dueDate) return null
  return new Date(`${row.dueDate}T12:00:00+03:30`)
}

export function packagePaymentPeriodAts(row: {
  method: string
  kind?: string
  createdAt: Date
  dueDate: string | null
}): Date[] {
  const settle = packageSettlementAt(row)
  if (!settle) return [row.createdAt]
  if (settle.getTime() === row.createdAt.getTime()) return [row.createdAt]
  return [row.createdAt, settle]
}

export function periodWindow(period: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period)
  if (!m) return null
  const [y, mo] = [Number(m[1]), Number(m[2])]
  if (mo < 1 || mo > 12) return null
  const start = parseJalali(`${y}/${String(mo).padStart(2, "0")}/01`)
  const next = mo === 12 ? `${y + 1}/01/01` : `${y}/${String(mo + 1).padStart(2, "0")}/01`
  const end = parseJalali(next)
  if (!start || !end) return null
  const tehran = (d: Date) => new Date(`${toIsoDateOnly(d)}T00:00:00+03:30`)
  const window = { from: tehran(start), to: tehran(end) }
  if (Number.isNaN(window.from.getTime()) || Number.isNaN(window.to.getTime())) return null
  return window
}

export function jalaliPeriodOf(at: Date): string {
  const shifted = new Date(at.getTime() + 3.5 * 3_600_000)
  const wall = new Date(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate())
  return formatJalaliRaw(wall, "yyyy-MM")
}

export function periodsBetween(from: Date, to: Date): string[] {
  if (to.getTime() < from.getTime()) return periodsBetween(to, from)
  const periods: string[] = []
  let cursor = from
  for (let guard = 0; guard < 600; guard++) {
    const period = jalaliPeriodOf(cursor)
    periods.push(period)
    const window = periodWindow(period)
    if (!window || window.to.getTime() > to.getTime()) break
    cursor = window.to
  }
  return [...new Set(periods)]
}

export type DeskVisit = {
  prepaid: number
  records: Array<{ id: string; net: number; paidAmount: number; fromPackage: boolean }>
  payments: Array<{ kind: "payment" | "discount" | "refund"; amount: number }>
}

export function deskReductions(v: DeskVisit): Map<string, number> {
  const out = new Map<string, number>()
  const payable = v.records.filter((r) => !r.fromPackage && r.net > 0)
  const total = payable.reduce((s, r) => s + r.net, 0)
  if (total <= 0) return out
  const sum = (k: DeskVisit["payments"][number]["kind"]) =>
    v.payments.filter((p) => p.kind === k).reduce((s, p) => s + p.amount, 0)
  const discount = sum("discount")
  const paid = v.prepaid + payable.reduce((s, r) => s + r.paidAmount, 0) + sum("payment")
  const overpaid = Math.max(0, paid - Math.max(0, total - discount))
  const refundLoss = Math.max(0, sum("refund") - overpaid)
  const reduction = Math.min(total, discount + refundLoss)
  if (reduction <= 0) return out
  let left = reduction
  payable.forEach((r, i) => {
    const share = i === payable.length - 1 ? left : Math.floor((reduction * r.net) / total)
    left -= share
    if (share > 0) out.set(r.id, share)
  })
  return out
}

/**
 * Conflict groups for save validation.
 * RENT conflicts with other RENT (incl. legacy rent_plus).
 * Percent conflicts only when line scopes overlap (checked in route).
 * Legacy rent_plus conflicts with both rent and any percent (composite).
 */
const RENT_TYPES = ["rent", "fixed_rent", "rent_plus_referral_pct"] as const
const PERCENT_TYPES = [
  "sales_pct",
  "profit_pct",
  "service_pct",
  "profit_split_after_cost",
  "rent_plus_referral_pct",
] as const

export const CONTRACT_CONFLICTS: Record<string, string[]> = {
  rent: [...RENT_TYPES],
  fixed_rent: [...RENT_TYPES],
  sales_pct: [...PERCENT_TYPES],
  profit_pct: [...PERCENT_TYPES],
  service_pct: [...PERCENT_TYPES],
  profit_split_after_cost: [...PERCENT_TYPES],
  rent_plus_referral_pct: [...new Set([...RENT_TYPES, ...PERCENT_TYPES])],
}

const rentOf = (c: SettlementContract) => {
  const n = normalizeRuleType(c.ruleType)
  if (n === "rent_plus_referral_pct") return c.rentAmount ?? 0
  return c.rate
}

export function computeSettlements(
  records: SettlementRecord[],
  contracts: SettlementContract[],
  periodFrom: Date,
  periodTo: Date,
  owningLineIds: ReadonlySet<string> = new Set(),
  categoryTree: CategoryNode[] = [],
  /**
   * ارائه‌دهنده‌های «مال کلینیک» (مثلاً واحد لیزر پس از LAZ-68).
   * بدون قرارداد درصدی: ۱۰۰٪ کلینیک، **بدون** پرچم `noContract*` و بدون
   * معافیت `own_client_full`. اجارهٔ فعالِ باقی‌مانده همچنان مسیر اجاره را می‌رود
   * (clinic_owned beats leftover pure-rent — e8d3010).
   */
  clinicOwnedProviderIds: ReadonlySet<string> = new Set(),
): ProviderSettlement[] {
  const out = new Map<string | null, ProviderSettlement>()
  const get = (providerId: string | null): ProviderSettlement => {
    let s = out.get(providerId)
    if (!s) {
      s = {
        providerId,
        gross: 0,
        consumableCost: 0,
        clinicShare: 0,
        clinicNetAfterMaterials: 0,
        providerShare: 0,
        referralCommission: 0,
        detail: { lines: [], exempt: emptyExempt(), noContractRecordIds: [], noContractCount: 0 },
      }
      out.set(providerId, s)
    }
    return s
  }

  const pushExempt = (
    s: ProviderSettlement,
    rec: SettlementRecord,
    reason: ExemptReason,
    net: number,
    desk: number,
  ) => {
    s.detail.exempt.records.push({
      recordId: rec.id,
      reason,
      net,
      consumableCost: rec.consumableCost,
      deskDiscount: desk,
    })
    s.detail.exempt.totalNet += net
    s.detail.exempt.totalConsumableCost += rec.consumableCost
    s.detail.exempt.totalDeskDiscount += desk
  }

  // Monthly rent lines (rent / fixed_rent / legacy rent_plus)
  const rentByProvider = new Map<string, SettlementContract>()
  for (const c of contracts) {
    if (!isRentRule(c.ruleType)) continue
    if (c.effectiveFrom.getTime() >= periodTo.getTime()) continue
    if (c.effectiveTo && c.effectiveTo.getTime() <= periodFrom.getTime()) continue
    const prev = rentByProvider.get(c.providerId)
    if (!prev || newer(c, prev)) rentByProvider.set(c.providerId, c)
  }
  for (const c of rentByProvider.values()) {
    const s = get(c.providerId)
    const amount = rentOf(c)
    s.clinicShare += amount
    s.clinicNetAfterMaterials += amount
    s.detail.lines.push({ type: "fixed_rent", amount })
  }

  // PROFIT_PCT period pools: key = providerId + contract identity
  type ProfitPool = {
    contract: SettlementContract
    baseAfterShared: number
    clinicDiscount: number
    materials: number
    recordIds: string[]
  }
  const profitPools = new Map<string, ProfitPool>()
  const poolKey = (providerId: string, c: SettlementContract) =>
    `${providerId}:${c.id ?? `${c.rate}:line:${c.lineId ?? "all"}`}`

  for (const rec of records) {
    if (rec.providerId === null) {
      const s = get(null)
      const { shared, clinic } = discountParts(rec)
      const net = rec.amount - shared - clinic
      s.gross += net
      s.clinicShare += net
      s.clinicNetAfterMaterials += net
      s.detail.lines.push({ type: "clinic_package", recordId: rec.id, amount: net })
      continue
    }

    const s = get(rec.providerId)
    const { shared: Ds, clinic: Dc } = discountParts(rec)
    const net = rec.amount - Ds - Dc
    const desk = rec.deskDiscount ?? 0
    s.gross += net - desk
    s.consumableCost += rec.consumableCost
    if (desk) {
      s.clinicShare -= desk
      s.clinicNetAfterMaterials -= desk
      s.detail.lines.push({ type: "desk_discount", recordId: rec.id, amount: desk })
    }

    const contract = pickServiceContract(contracts, rec, categoryTree)
    const rent = rentByProvider.get(rec.providerId)
    const rentNorm = rent ? normalizeRuleType(rent.ruleType) : null
    // Any active percent for this provider at visit time (scoped or not).
    // When percent contracts exist but none match category → noContract flag,
    // not pure-rent full (LAZ-72 ProviderG outside-scope review).
    const hasAnyPercent = contracts.some(
      (c) =>
        c.providerId === rec.providerId &&
        isPercentRule(c.ruleType) &&
        activeAt(c, rec.performedAt),
    )

    // واحد لیزر کلینیک: بدون قرارداد درصد → پول کلینیک، حتی اگر اجارهٔ ماهانه
    // هنوز باز باشد (اجاره از حلقهٔ ماهانه می‌آید؛ خدمت نباید pure rent شود).
    if (clinicOwnedProviderIds.has(rec.providerId) && !contract) {
      const clinicCut = net - rec.consumableCost
      s.clinicShare += clinicCut
      s.clinicNetAfterMaterials += clinicCut
      s.detail.lines.push({ type: "clinic_owned", recordId: rec.id, amount: net })
      if (rec.consumableCost) {
        s.detail.lines.push({ type: "clinic_owned_consumables", recordId: rec.id, amount: rec.consumableCost })
      }
      continue
    }

    // Pure rent only when the provider has NO percent contracts at all
    if (
      rent &&
      rentNorm === "rent" &&
      activeAt(rent, rec.performedAt) &&
      !contract &&
      !hasAnyPercent
    ) {
      s.providerShare += net
      s.detail.lines.push({ type: "pure_rent_full", recordId: rec.id, amount: net, exempt: true })
      if (rec.consumableCost) {
        s.detail.lines.push({
          type: "renter_consumables",
          recordId: rec.id,
          amount: rec.consumableCost,
          exempt: true,
        })
      }
      pushExempt(s, rec, "pure_rent", net, desk)
      continue
    }

    // Own-client exemption:
    // • LAZ-67: ownsClients + same-line origin → 100% provider for ALL percent
    // • Legacy rent_plus_referral_pct: same (composite always meant referral-only %)
    const ownClient = rec.patientOriginLineId !== null && rec.patientOriginLineId === rec.lineId
    const owns = owningLineIds.has(rec.lineId)
    const legacyRentPlus =
      contract !== null && normalizeRuleType(contract.ruleType) === "rent_plus_referral_pct"
    if (
      ownClient &&
      !clinicOwnedProviderIds.has(rec.providerId) &&
      (owns || legacyRentPlus)
    ) {
      s.providerShare += net
      s.detail.lines.push({ type: "own_client_full", recordId: rec.id, amount: net, exempt: true })
      if (rec.consumableCost) {
        s.detail.lines.push({
          type: "own_client_consumables",
          recordId: rec.id,
          amount: rec.consumableCost,
          exempt: true,
        })
      }
      pushExempt(s, rec, "own_client", net, desk)
      continue
    }

    if (!contract) {
      // Provider share 0 + manual-review flag; residual stays with clinic (current).
      s.detail.noContractCount++
      if (s.detail.noContractRecordIds.length < NO_CONTRACT_ID_CAP) {
        s.detail.noContractRecordIds.push(rec.id)
      }
      const clinicCut = net - rec.consumableCost
      s.clinicShare += clinicCut
      s.clinicNetAfterMaterials += clinicCut
      continue
    }

    const kind = normalizeRuleType(contract.ruleType)

    // Legacy composite: treat as sales_pct + own-client already handled when ownsClients
    // When NOT ownsClients, rent_plus behaves like sales on every client
    if (kind === "sales_pct" || kind === "rent_plus_referral_pct") {
      const baseAfterShared = rec.amount - Ds
      const providerShare = pct(baseAfterShared, 100 - contract.rate)
      const clinicCut = pct(baseAfterShared, contract.rate) - Dc
      const clinicNet = clinicCut - rec.consumableCost
      s.providerShare += providerShare
      s.clinicShare += clinicCut
      s.clinicNetAfterMaterials += clinicNet
      s.detail.lines.push({
        type: kind === "rent_plus_referral_pct" ? "sales_pct" : "sales_pct",
        recordId: rec.id,
        providerShare,
        clinicShare: clinicCut,
        clinicNetAfterMaterials: clinicNet,
        discountShared: Ds,
        discountClinic: Dc,
      })
      continue
    }

    if (kind === "profit_pct") {
      const key = poolKey(rec.providerId, contract)
      let pool = profitPools.get(key)
      if (!pool) {
        pool = {
          contract,
          baseAfterShared: 0,
          clinicDiscount: 0,
          materials: 0,
          recordIds: [],
        }
        profitPools.set(key, pool)
      }
      pool.baseAfterShared += rec.amount - Ds
      pool.clinicDiscount += Dc
      pool.materials += rec.consumableCost
      pool.recordIds.push(rec.id)
      continue
    }
  }

  // Apply PROFIT period pools
  for (const pool of profitPools.values()) {
    const s = get(pool.contract.providerId)
    const profitBase = pool.baseAfterShared - pool.materials
    const providerCut = pct(profitBase, 100 - pool.contract.rate)
    const clinicCut = pct(profitBase, pool.contract.rate) - pool.clinicDiscount
    s.providerShare += providerCut
    s.clinicShare += clinicCut
    s.clinicNetAfterMaterials += clinicCut
    s.detail.lines.push({
      type: "profit_pct",
      providerShare: providerCut,
      clinicShare: clinicCut,
      clinicNetAfterMaterials: clinicCut,
      baseAfterShared: pool.baseAfterShared,
      materials: pool.materials,
      discountClinic: pool.clinicDiscount,
      recordIds: pool.recordIds,
    })
  }

  return [...out.values()]
}
