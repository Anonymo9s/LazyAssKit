import { formatJalali } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"

/** بچ/انقضا فقط برای «مواد» — نه مصرفی و نه وسایل */
export const MATERIALS_CATEGORY = "مواد"

/** روزهایی که قبل از انقضا هشدار «نزدیک به انقضا» نشان داده می‌شود */
export const EXPIRY_WARN_DAYS = 30

const MS_PER_DAY = 24 * 60 * 60 * 1000

export function isNearExpiry(expiresAt: Date | null | undefined, now = new Date()): boolean {
  if (!expiresAt || !Number.isFinite(expiresAt.getTime())) return false
  const ms = expiresAt.getTime() - now.getTime()
  return ms >= 0 && ms <= EXPIRY_WARN_DAYS * MS_PER_DAY
}

/** انقضا گذشته است. لات در فهرست می‌ماند ولی نباید انتخاب شود. */
export function isExpired(expiresAt: Date | null | undefined, now = new Date()): boolean {
  if (!expiresAt || !Number.isFinite(expiresAt.getTime())) return false
  return expiresAt.getTime() < now.getTime()
}

/** سطح هشدار انقضا برای یک تاریخ لات؛ `null` یعنی تاریخی نیست */
export type ExpiryLevel = "expired" | "near" | "ok"

export function expiryLevel(
  expiresAt: Date | string | null | undefined,
  now = new Date(),
): ExpiryLevel | null {
  if (expiresAt == null || expiresAt === "") return null
  const d = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
  if (!Number.isFinite(d.getTime())) return null
  if (isExpired(d, now)) return "expired"
  if (isNearExpiry(d, now)) return "near"
  return "ok"
}

/** شمار قلم‌هایی که نزدیک انقضا یا منقضی‌اند — برای نشان تب «مواد» */
export function nearOrExpiredCount(
  items: { nearestExpiresAt?: string | Date | null }[],
  now = new Date(),
): number {
  return items.filter((item) => {
    const level = expiryLevel(item.nearestExpiresAt, now)
    return level === "near" || level === "expired"
  }).length
}

/** نمایش روز شمسی تهران برای تاریخ انقضای لات */
export function formatLotExpiry(expiresAt: Date | string): string {
  const d = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
  if (!Number.isFinite(d.getTime())) return ""
  return formatJalali(d)
}

/** انقضا فقط روی «مواد» در پاسخ فهرست می‌نشیند */
export function nearestExpiresAtForItem(
  category: string | null | undefined,
  itemId: string,
  expiryByItem: Map<string, Date>,
): string | null {
  if (category !== MATERIALS_CATEGORY) return null
  const d = expiryByItem.get(itemId)
  return d ? d.toISOString() : null
}

export type StockLotLabelInput = {
  lotCode: string | null
  expiresAt: Date | null
  qtyRemaining: number
}

export function lotLabel(lot: StockLotLabelInput): string {
  const code = lot.lotCode?.trim() || "—"
  // `formatJalali` روز تهران را می‌دهد (نه `toISOString`ی UTC)
  const exp =
    lot.expiresAt && Number.isFinite(lot.expiresAt.getTime())
      ? formatJalali(lot.expiresAt)
      : "بدون انقضا"
  return `${code} · ${exp} · مانده ${toPersianDigits(String(lot.qtyRemaining))}`
}
