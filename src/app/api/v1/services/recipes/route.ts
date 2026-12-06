// نسخهٔ مصرفیِ **همهٔ** خدمت‌ها در یک درخواست (فاز ۵). صفحهٔ خدمات برای ستون
// «نسخهٔ مصرف» به‌ازای هر خدمت یک درخواست می‌زد — صد خدمت یعنی صد درخواست.
// شکلِ هر ردیف و قاعدهٔ دیدنِ موجودی همان `GET /services/:id/recipe` است.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { withAuth } from "@/lib/api-utils"

const recipes = schema.serviceRecipes
const items = schema.consumableItems

export const GET = withAuth(async (_request, { session }) => {
  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        serviceId: recipes.serviceId,
        itemId: recipes.itemId,
        qty: recipes.qty,
        name: items.name,
        unit: items.unit,
        stock: items.stock,
      })
      .from(recipes)
      .innerJoin(items, eq(items.id, recipes.itemId))
      .orderBy(items.name),
  )
  // موجودی انبار فقط برای نقش‌هایی که خودِ صفحهٔ انبار را دارند
  const maySeeStock = session.role === "management" || session.role === "secretary"
  const out: Record<string, Array<Record<string, unknown>>> = {}
  for (const { serviceId, stock, ...line } of rows)
    (out[serviceId] ??= []).push(maySeeStock ? { ...line, stock } : line)
  return NextResponse.json(out, { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } })
})
