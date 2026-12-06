// نسخهٔ مصرفی یک خدمت (طرح `5b`). مثل `PUT /shift-schedule` **کل مجموعه را
// جایگزین می‌کند** — ویرایشگر یک جدول است، پس حالت نیمه‌نوشته نمی‌سازد.
import { and, eq, isNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { serviceRecipePutSchema } from "@/lib/schemas"

const recipes = schema.serviceRecipes
const items = schema.consumableItems
const services = schema.serviceCatalog

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const rows = await withTenant(session.tid, (tx) =>
      tx
        .select({
          itemId: recipes.itemId,
          qty: recipes.qty,
          name: items.name,
          unit: items.unit,
          category: items.category,
          stock: items.stock,
        })
        .from(recipes)
        .innerJoin(items, eq(items.id, recipes.itemId))
        .where(eq(recipes.serviceId, id))
        .orderBy(items.name),
    )
    // صفحهٔ خدمات را همهٔ نقش‌ها می‌بینند (`app-nav`: `ALL`)، پس مسیر بسته
    // نمی‌شود؛ ولی **موجودی انبار** دادهٔ انبارداری است و فقط برای نقش‌هایی
    // می‌آید که خودِ صفحهٔ انبار را دارند. بقیه فقط ترکیب نسخه را می‌بینند.
    const maySeeStock = session.role === "management" || session.role === "secretary"
    return NextResponse.json(
      maySeeStock
        ? rows
        : rows.map((r) => ({ itemId: r.itemId, qty: r.qty, name: r.name, unit: r.unit, category: r.category })),
    )
  },
)

export const PUT = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = serviceRecipePutSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success)
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const { items: lines } = parsed.data

    // یک قلم دوبار در نسخه یعنی کاربر اشتباه زده — `unique` دیتابیس هم می‌گیردش
    // ولی پیام ۵۰۰ به‌درد کاربر نمی‌خورد
    if (new Set(lines.map((l) => l.itemId)).size !== lines.length)
      return jsonError(400, "هر قلم فقط یک‌بار در نسخه می‌آید")

    try {
      const rows = await withTenant(session.tid, async (tx) => {
        const [service] = await tx
          .select({ id: services.id })
          .from(services)
          .where(eq(services.id, id))
          .limit(1)
        if (!service) throw new HttpError(404, "خدمت پیدا نشد")

        // وجود قلم‌ها **داخل** تراکنش چک می‌شود، وگرنه نسخه به قلم مستأجر دیگر
        // ارجاع می‌داد
        for (const line of lines) {
          const [item] = await tx
            .select({ id: items.id })
            .from(items)
            .where(and(eq(items.id, line.itemId), isNull(items.archivedAt)))
            .limit(1)
          if (!item) throw new HttpError(400, "قلم مصرفی پیدا نشد")
        }

        await tx.delete(recipes).where(and(eq(recipes.serviceId, id)))
        const inserted = lines.length
          ? await tx
              .insert(recipes)
              .values(
                lines.map((l) => ({
                  tenantId: session.tid,
                  serviceId: id,
                  itemId: l.itemId,
                  qty: l.qty,
                })),
              )
              .returning()
          : []
        await logAudit(tx, session, {
          action: "replace",
          entity: "service_recipe",
          entityId: id,
          diff: { items: lines },
        })
        return inserted
      })
      return NextResponse.json(rows)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary"],
)
