import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm"

import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { isExpired } from "@/lib/stock-lot-display"

export {
  EXPIRY_WARN_DAYS,
  MATERIALS_CATEGORY,
  expiryLevel,
  formatLotExpiry,
  isExpired,
  isNearExpiry,
  lotLabel,
  nearOrExpiredCount,
  nearestExpiresAtForItem,
} from "@/lib/stock-lot-display"

export type StockLotRow = {
  id: string
  lotCode: string | null
  expiresAt: Date | null
  qtyRemaining: number
}

/**
 * لات‌هایی که FEFO / مصرف مجازند: مانده > ۰ و تاریخ انقضا نگذشته
 * (بدون تاریخ انقضا مجاز است). لات منقضی در فهرست UI می‌ماند ولی اینجا نیست.
 */
export function lotsEligibleForConsumption<T extends { expiresAt: Date | null; qtyRemaining: number }>(
  lots: T[],
  now = new Date(),
): T[] {
  return lots.filter((lot) => lot.qtyRemaining > 0 && !isExpired(lot.expiresAt, now))
}

export async function listOpenLots(
  tx: Tx,
  tenantId: string,
  itemId: string,
): Promise<StockLotRow[]> {
  return tx
    .select({
      id: schema.stockLots.id,
      lotCode: schema.stockLots.lotCode,
      expiresAt: schema.stockLots.expiresAt,
      qtyRemaining: schema.stockLots.qtyRemaining,
    })
    .from(schema.stockLots)
    .where(
      and(
        eq(schema.stockLots.tenantId, tenantId),
        eq(schema.stockLots.itemId, itemId),
        gt(schema.stockLots.qtyRemaining, 0),
      ),
    )
    .orderBy(
      sql`${schema.stockLots.expiresAt} asc nulls last`,
      asc(schema.stockLots.createdAt),
    )
}

/**
 * نزدیک‌ترین تاریخ انقضای لاتِ باز به‌ازای هر قلم — برای فهرست انبار.
 * فقط ردیف‌هایی با `expires_at` پر؛ لات بدون انقضا هشدار نمی‌گیرد.
 */
export async function mapNearestOpenLotExpiry(
  tx: Tx,
  tenantId: string,
): Promise<Map<string, Date>> {
  const rows = await tx
    .select({
      itemId: schema.stockLots.itemId,
      nearestExpiresAt: sql<Date>`min(${schema.stockLots.expiresAt})`.as("nearest_expires_at"),
    })
    .from(schema.stockLots)
    .where(
      and(
        eq(schema.stockLots.tenantId, tenantId),
        gt(schema.stockLots.qtyRemaining, 0),
        isNotNull(schema.stockLots.expiresAt),
      ),
    )
    .groupBy(schema.stockLots.itemId)

  const map = new Map<string, Date>()
  for (const row of rows) {
    if (row.nearestExpiresAt) map.set(row.itemId, new Date(row.nearestExpiresAt))
  }
  return map
}

/**
 * یک لات با مانده کافی برمی‌گرداند — FEFO یا لاتِ انتخاب‌شده.
 * MVP: کل مقدار باید از **یک** لات بیاید.
 * لات منقضی هرگز انتخاب یا مصرف نمی‌شود (هم‌تراز UI که آن را disable می‌کند).
 */
export async function resolveLotForUsage(
  tx: Tx,
  tenantId: string,
  itemId: string,
  qty: number,
  preferredLotId?: string | null,
  now = new Date(),
): Promise<string | null> {
  const lots = await listOpenLots(tx, tenantId, itemId)
  const usable = lotsEligibleForConsumption(lots, now)
  if (!usable.length) {
    if (preferredLotId) {
      const preferred = lots.find((l) => l.id === preferredLotId)
      if (preferred && isExpired(preferred.expiresAt, now)) {
        throw new HttpError(409, "لات انتخاب‌شده منقضی است")
      }
      if (preferred) throw new HttpError(400, "ماندهٔ لات برای این مقدار کافی نیست")
      throw new HttpError(400, "لات انتخاب‌شده موجود نیست یا تمام شده")
    }
    // فقط لات منقضی مانده، یا هیچ لاتی نیست — مثل «لات باز نداریم» رفتار کن
    return null
  }

  const pick =
    preferredLotId != null
      ? usable.find((l) => l.id === preferredLotId)
      : usable.find((l) => l.qtyRemaining >= qty)

  if (preferredLotId && !pick) {
    const preferred = lots.find((l) => l.id === preferredLotId)
    if (preferred && isExpired(preferred.expiresAt, now)) {
      throw new HttpError(409, "لات انتخاب‌شده منقضی است")
    }
    if (!preferred) throw new HttpError(400, "لات انتخاب‌شده موجود نیست یا تمام شده")
    throw new HttpError(400, "ماندهٔ لات برای این مقدار کافی نیست")
  }
  if (!pick) {
    throw new HttpError(409, "موجودی لات کافی نیست — ورود با بچ/انقضا ثبت کنید یا مقدار را کم کنید")
  }
  if (pick.qtyRemaining < qty) {
    throw new HttpError(409, "ماندهٔ لات برای این مقدار کافی نیست")
  }

  const [updated] = await tx
    .update(schema.stockLots)
    .set({
      qtyRemaining: sql`${schema.stockLots.qtyRemaining} - ${qty}`,
      updatedAt: new Date(),
    })
    .where(and(eq(schema.stockLots.id, pick.id), eq(schema.stockLots.tenantId, tenantId)))
    .returning({ id: schema.stockLots.id })
  if (!updated) throw new HttpError(409, "کسر از لات ناموفق بود")

  return pick.id
}

/** آیا این قلم لات بازِ **غیرمنقضی** دارد؟ برای تصمیم FEFO در ثبت خودکار نسخه */
export async function itemHasOpenLots(tx: Tx, tenantId: string, itemId: string, now = new Date()): Promise<boolean> {
  const lots = await listOpenLots(tx, tenantId, itemId)
  return lotsEligibleForConsumption(lots, now).length > 0
}