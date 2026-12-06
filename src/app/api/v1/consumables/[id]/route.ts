import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { pgCode } from "@/lib/patient-code"
import { consumableItemPatchSchema } from "@/lib/schemas"
import { isHumanManager } from "@/lib/session"

const items = schema.consumableItems

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(async (request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  const parsed = consumableItemPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  // بایگانی فقط مدیریت — منشی بقیهٔ فیلدها را می‌تواند بزند (v1.69)
  if (body.archived !== undefined && !isHumanManager(session)) return jsonError(403, "فقط مدیریت اجازهٔ بایگانی دارد")

  // `stockDelta` ستون نیست، دستور جمع است — به `SQL` ترجمه می‌شود تا افزایش
  // اتمی بماند و دو ورودِ همزمان همدیگر را پاک نکنند. تأمین‌کننده و قیمت خرید
  // ستونِ قلم نیستند — فقط روی ردیفِ دفتر حرکت می‌نشینند (v1.33). `archived`
  // هم ستون نیست، به `archivedAt` ترجمه می‌شود.
  const { stockDelta, supplier, unitPurchasePrice, lotCode, expiresAt, archived, ...fields } = body
  const intakeLotCode =
    typeof lotCode === "string" && lotCode.trim() ? lotCode.trim().slice(0, 80) : null
  const intakeExpiresAt = expiresAt ? new Date(expiresAt) : null
  if (intakeExpiresAt && Number.isNaN(intakeExpiresAt.getTime())) {
    return jsonError(400, "تاریخ انقضا نامعتبر است")
  }
  const archivedFields = archived === undefined ? {} : { archivedAt: archived ? new Date() : null }
  // ورودِ کالا با قیمت خرید، بهای واحد را هم به‌روز می‌کند (فاز ۵) — وگرنه
  // بهای تمام‌شدهٔ خدمت‌های بعدی با قیمتِ کهنه حساب می‌شد.
  // ponytail: آخرین قیمت خرید، نه میانگین موزون؛ اگر مالک میانگین خواست همین‌جا
  const costFromIntake =
    stockDelta !== undefined && stockDelta > 0 && unitPurchasePrice ? { unitCost: unitPurchasePrice } : {}
  const patch =
    stockDelta === undefined
      ? { ...fields, ...archivedFields }
      : { ...fields, ...archivedFields, ...costFromIntake, stock: sql`${items.stock} + ${stockDelta}` }

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // قفل ردیف: دلتای «اصلاح موجودی» از همین عددِ قفل‌شده حساب می‌شود تا دو
      // ویرایشِ هم‌زمان یک حرکت را دوبار یا غلط ننویسند
      const [before] = await tx
        .select({ stock: items.stock, archivedAt: items.archivedAt, category: items.category })
        .from(items)
        .where(eq(items.id, id))
        .limit(1)
        .for("update")
      if (!before) throw new HttpError(404, "قلم مصرفی پیدا نشد")
      // بچ/انقضا فقط «مواد» — دستهٔ نهایی بعد از همین PATCH
      const nextCategory = fields.category !== undefined ? fields.category : before.category
      const lotExpiryAllowed = nextCategory === "مواد"
      if ((intakeLotCode || intakeExpiresAt) && !lotExpiryAllowed) {
        throw new HttpError(400, "بچ و تاریخ انقضا فقط برای مواد مجاز است")
      }
      const [updated] = await tx
        .update(items)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(items.id, id))
        .returning()
      if (!updated) throw new HttpError(404, "قلم مصرفی پیدا نشد")
      // بایگانی = آبشارِ همان نسخه که `DELETE` می‌کند: قلمی که دیگر خریدنی/
      // مصرفی نیست نباید در نسخهٔ خدمتی بماند و بی‌صدا ثبتِ خدمتِ بعدی را با
      // `400 قلم مصرفی پیدا نشد` بترکاند یا (بدتر) موجودیِ رهاشده را کم کند
      const removedFromRecipes = archived
        ? await tx
            .delete(schema.serviceRecipes)
            .where(eq(schema.serviceRecipes.itemId, id))
            .returning({ serviceId: schema.serviceRecipes.serviceId, qty: schema.serviceRecipes.qty })
        : []
      // دفتر حرکت انبار (v1.33): ورود = دلتای درخواستی؛ نشاندنِ مطلقِ `stock`
      // (فرم ویرایش قلم) = اختلاف با قبل، فقط اگر واقعاً عوض شده باشد
      const movement =
        stockDelta !== undefined
          ? { kind: "intake", qty: stockDelta, note: null as string | null }
          : fields.stock !== undefined && updated.stock !== before.stock
            ? {
                kind: "correction",
                qty: Math.round((updated.stock - before.stock) * 1000) / 1000,
                // تاریخچهٔ قلم باید بگوید «از چند به چند» (v1.84)، نه فقط دلتا
                note: `تغییر موجودی از ${before.stock} به ${updated.stock}`,
              }
            : null
      if (movement) {
        // بچ/انقضا فقط روی مواد؛ ردیف لات برای همهٔ ورودها می‌ماند تا FEFO نشکند
        const lotCodeForLedger = movement.kind === "intake" && lotExpiryAllowed ? intakeLotCode : null
        const expiresAtForLedger = movement.kind === "intake" && lotExpiryAllowed ? intakeExpiresAt : null
        const [ledger] = await tx
          .insert(schema.stockMovements)
          .values({
            tenantId: session.tid,
            itemId: id,
            kind: movement.kind,
            qty: movement.qty,
            unitPurchasePrice: unitPurchasePrice ?? null,
            supplier: supplier ?? null,
            lotCode: lotCodeForLedger,
            expiresAt: expiresAtForLedger,
            note: movement.note,
            createdBy: session.uid,
          })
          .returning({ id: schema.stockMovements.id })
        if (movement.kind === "intake" && ledger) {
          await tx.insert(schema.stockLots).values({
            tenantId: session.tid,
            itemId: id,
            lotCode: lotCodeForLedger,
            expiresAt: expiresAtForLedger,
            qtyRemaining: movement.qty,
            intakeMovementId: ledger.id,
          })
        }
      }
      // موجودی حاصل هم ثبت می‌شود، نه فقط دلتای درخواستی — وگرنه از روی ممیزی
      // نمی‌شد فهمید ورود روی چه عددی نشست
      await logAudit(tx, session, {
        action: "update",
        entity: "consumable_item",
        entityId: id,
        diff: {
          ...(stockDelta === undefined ? body : { ...body, stock: updated.stock }),
          // مدیریت وضعیت بایگانی باید در ممیزی «قبل/بعد» باشد، نه فقط پرچمِ درخواستی
          ...(archived === undefined ? {} : { archivedAt: [before.archivedAt, updated.archivedAt] }),
          ...(removedFromRecipes.length ? { removedFromRecipes } : {}),
        },
      })
      // ردیفِ جدا به‌ازای هر خدمتِ متأثر — همان الگوی `DELETE`، وگرنه «چه کسی
      // نسخهٔ خدمت X را عوض کرد» زیرِ `consumable_item` گم می‌شود
      for (const recipe of removedFromRecipes) {
        await logAudit(tx, session, {
          action: "update",
          entity: "service_recipe",
          entityId: recipe.serviceId,
          diff: { removedItemId: id, removedItemName: updated.name, qty: recipe.qty },
        })
      }
      return updated
    })
    return NextResponse.json(row)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
    // جمع‌شدن ورودها می‌تواند از `numeric` ستون بزند بیرون — پاسخ روشن، نه ۵۰۰
    if (pgCode(error) === "22003") return jsonError(409, "موجودی از حد مجاز ستون بیشتر می‌شود")
    throw error
  }
}, ["management", "secretary"])

/**
 * حذف قلم انبار. همان تفکیک `DELETE /services/:id`: ارجاعِ **نسخه‌ای** با قلم
 * می‌رود، ارجاعِ **مصرفِ ثبت‌شده** جلوی حذف را می‌گیرد. نسخه فقط می‌گوید این خدمت
 * چه چیزی لازم دارد؛ قلمی که دیگر وجود ندارد از نسخه هم بیرون می‌رود. ولی مصرفِ
 * ثبت‌شده تاریخچه و بهای تمام‌شده است و پاک‌کردنش گزارش را دروغ می‌کند.
 */
export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
  try {
    const removed = await withTenant(session.tid, async (tx) => {
      // بدون آبشارِ نسخه، قلمی که فقط در نسخهٔ یک خدمت نشسته و هرگز مصرف نشده
      // هم حذف‌نشدنی می‌شد — همان باگی که `v1.23` برای خدمت بست.
      //
      // ⚠️ `isHumanManager` نه `role === "management"`: نشستِ توکن `baryon` هم
      // نقشِ `management` می‌گیرد، و این آبشار **نسخهٔ خدمت‌های دیگر** را عوض
      // می‌کند — نه فقط ردیفِ خودِ قلم را. چنین کاری آدمِ پاسخ‌گو می‌خواهد
      const inRecipe = await tx
        .select({ serviceId: schema.serviceRecipes.serviceId })
        .from(schema.serviceRecipes)
        .where(eq(schema.serviceRecipes.itemId, id))
        .limit(1)
      if (inRecipe.length && !isHumanManager(session)) {
        // پیامِ اختصاصی، وگرنه توکن `23503`ِ نسخه را می‌گرفت و «در خدمتِ
        // ثبت‌شده مصرف شده» می‌دید — که برای این علت **غلط** است
        throw new HttpError(409, "این قلم در نسخهٔ خدمت است و حذفش از حساب کاربری مدیر انجام می‌شود")
      }
      // `qty` هم برمی‌گردد نه فقط `serviceId`: «این خدمت دو ویال لازم داشت»
      // جای دیگری نوشته نشده و بدون آن ممیزی بازسازی‌شدنی نیست
      const recipes = await tx
        .delete(schema.serviceRecipes)
        .where(eq(schema.serviceRecipes.itemId, id))
        .returning({
          serviceId: schema.serviceRecipes.serviceId,
          qty: schema.serviceRecipes.qty,
        })
      const [row] = await tx.delete(items).where(eq(items.id, id)).returning()
      if (!row) throw new HttpError(404, "قلم مصرفی پیدا نشد")
      await logAudit(tx, session, {
        action: "delete",
        entity: "consumable_item",
        entityId: id,
        diff: { ...row, removedFromRecipes: recipes },
      })
      // ردیفِ جدا به‌ازای هر خدمتِ متأثر، با همان `entity` و `entityId`ِ
      // ویرایشگرِ نسخه (`PUT /services/:id/recipe`). بدون این، پرس‌وجوی «چه
      // کسی نسخهٔ خدمت `X` را عوض کرد» این تغییر را **نمی‌دید**: همه‌چیز زیرِ
      // `consumable_item` می‌نشست و آن‌جا کسی دنبالش نمی‌گردد
      for (const recipe of recipes) {
        await logAudit(tx, session, {
          action: "update",
          entity: "service_recipe",
          entityId: recipe.serviceId,
          diff: { removedItemId: id, removedItemName: row.name, qty: recipe.qty },
        })
      }
      return { ...row, removedFromRecipes: recipes }
    })
    return NextResponse.json(removed)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
    // مصرف ثبت‌شده دارد — FK جلوی حذف را می‌گیرد (کد از هر دو لایه drizzle خوانده می‌شود)
    const code = pgCode(error) ?? pgCode((error as { cause?: unknown }).cause)
    if (code === "23503") return jsonError(409, "این قلم در خدمتِ ثبت‌شده مصرف شده و حذف‌شدنی نیست", "usage_locked")
    throw error
  }
}, ["management"])
