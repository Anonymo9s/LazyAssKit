// تاریخچهٔ انبارِ یک قلم (v1.33) — «کِی چقدر از کجا به چه قیمتی آمد و کی زد».
//
// دفترش `stock_movements` است. از فاز ۵ مصرفِ خدمت (`consumable_usages`) هم با نوع
// `usage` کنارش می‌آید — وگرنه تاریخچه کم‌شدنِ موجودی را توضیح نمی‌داد. نقش‌ها همان صفحهٔ انبار: قیمت خرید بهای تمام‌شده است و فروش/لاین نمی‌بیند.
import { desc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, parseLimit, withAuth } from "@/lib/api-utils"

const movements = schema.stockMovements
const users = schema.users

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const limit = parseLimit(new URL(request.url).searchParams, "limit", 50, 500)
    const rows = await withTenant(session.tid, async (tx) => {
      const ledger = await tx
        .select({
          id: movements.id,
          kind: movements.kind,
          qty: movements.qty,
          unitPurchasePrice: movements.unitPurchasePrice,
          supplier: movements.supplier,
          note: movements.note,
          lotCode: movements.lotCode,
          expiresAt: movements.expiresAt,
          createdByName: users.name,
          createdAt: movements.createdAt,
        })
        .from(movements)
        .leftJoin(users, eq(users.id, movements.createdBy))
        .where(eq(movements.itemId, id))
        .orderBy(desc(movements.createdAt))
        // سقف لازم است: دفترِ قلمی که سالی صد بار ورود می‌خورد بی‌سقف بود و
        // دیالوگ هم همه را رندر می‌کرد (یافتهٔ بازبینی). تازه‌ترین‌ها کافی‌اند —
        // بقیه کارِ گزارش است نه دیالوگ.
        .limit(limit)
      const usages = await tx
        .select({
          id: schema.consumableUsages.id,
          qty: schema.consumableUsages.qty,
          serviceName: schema.serviceCatalog.name,
          providerName: schema.providers.name,
          createdAt: schema.consumableUsages.createdAt,
        })
        .from(schema.consumableUsages)
        .innerJoin(schema.serviceRecords, eq(schema.serviceRecords.id, schema.consumableUsages.serviceRecordId))
        .innerJoin(schema.serviceCatalog, eq(schema.serviceCatalog.id, schema.serviceRecords.serviceId))
        .innerJoin(schema.providers, eq(schema.providers.id, schema.serviceRecords.providerId))
        .where(eq(schema.consumableUsages.itemId, id))
        .orderBy(desc(schema.consumableUsages.createdAt))
        .limit(limit)
      // نام بیمار عمداً نیست: تاریخچهٔ انبار دادهٔ بالینی لازم ندارد
      return [
        ...ledger,
        ...usages.map((u) => ({
          id: u.id,
          kind: "usage",
          qty: -u.qty,
          unitPurchasePrice: null,
          supplier: null,
          note: u.serviceName,
          createdByName: u.providerName,
          createdAt: u.createdAt,
        })),
      ]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit)
    })
    return NextResponse.json(rows, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  ["management", "secretary"],
)
