import { isNull, isNotNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { consumableItemCreateSchema } from "@/lib/schemas"
import { isHumanManager } from "@/lib/session"
import { nearestExpiresAtForItem } from "@/lib/stock-lot-display"
import { mapNearestOpenLotExpiry } from "@/lib/stock-lots"

const items = schema.consumableItems

/**
 * فرم ثبت خدمت لازمش دارد — همه نقش‌ها می‌خوانند،
 * ولی بهای تمام‌شده فقط برای مدیریت/منشی: نقش line طرفِ قرارداد تقسیم سود است.
 * پیش‌فرض قلم‌های بایگانی‌شده حذف می‌شوند تا از فهرست/انتخابگر نسخه/ثبت ورود
 * ناپدید شوند بدون آنکه تاریخچهٔ مصرف یا بهای تمام‌شده تغییر کند (v1.69).
 * `?archived=1` فقط برای مدیریت: فهرست بایگانی برای بازگردانی.
 *
 * `nearestExpiresAt`: نزدیک‌ترین انقضای لاتِ باز برای دستهٔ «مواد» (LAZ-37).
 */
export const GET = withAuth(async (request, { session }) => {
  const wantArchived = new URL(request.url).searchParams.get("archived") === "1"
  if (wantArchived && !isHumanManager(session)) return jsonError(403, "فقط مدیریت به فهرست بایگانی دسترسی دارد")
  const { rows, expiryByItem } = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select()
      .from(items)
      .where(wantArchived ? isNotNull(items.archivedAt) : isNull(items.archivedAt))
      .orderBy(items.name, items.id)
    const expiryByItem = wantArchived ? new Map<string, Date>() : await mapNearestOpenLotExpiry(tx, session.tid)
    return { rows, expiryByItem }
  })
  const canSeeCost = session.role === "management" || session.role === "secretary"
  // فقط **بها** پنهان می‌شود، نه بقیهٔ ستون‌ها. قبلاً پاسخ به `{id,name,unit}`
  // بریده می‌شد و صفحهٔ انبار برای فروش/لاین در ستون موجودی رشتهٔ `undefined`
  // و نشانِ سبزِ «کافی» روی قلمِ تمام‌شده نشان می‌داد.
  const withExpiry = rows.map((row) => ({
    ...row,
    nearestExpiresAt: nearestExpiresAtForItem(row.category, row.id, expiryByItem),
  }))
  return NextResponse.json(
    canSeeCost
      ? withExpiry
      : withExpiry.map((row) => {
          const { unitCost, ...rest } = row
          void unitCost
          return rest
        }),
  )
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = consumableItemCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [inserted] = await tx.insert(items).values({ ...body, tenantId: session.tid }).returning()
      await logAudit(tx, session, { action: "create", entity: "consumable_item", entityId: inserted.id, diff: body })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])
