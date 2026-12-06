import { and, asc, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { serviceCategoryCreateSchema } from "@/lib/schemas"

const cats = schema.serviceCategories
const lines = schema.serviceLines

/** همه نقش‌ها دسته‌ها را برای انتخاب‌گر می‌خوانند؛ نوشتن فقط مدیریت. */
export const GET = withAuth(async (_request, { session }) => {
  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: cats.id,
        parentId: cats.parentId,
        lineId: cats.lineId,
        name: cats.name,
        sortOrder: cats.sortOrder,
        createdAt: cats.createdAt,
        updatedAt: cats.updatedAt,
      })
      .from(cats)
      .orderBy(asc(cats.lineId), asc(cats.sortOrder), asc(cats.name), asc(cats.id)),
  )
  return NextResponse.json(rows)
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = serviceCategoryCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [line] = await tx
        .select({ id: lines.id })
        .from(lines)
        .where(eq(lines.id, body.lineId))
        .limit(1)
      if (!line) throw new HttpError(400, "لاین پیدا نشد")

      const [dup] = await tx
        .select({ id: cats.id })
        .from(cats)
        .where(and(eq(cats.lineId, body.lineId), eq(cats.name, body.name)))
        .limit(1)
      if (dup) throw new HttpError(409, "دستهٔ هم‌نام روی این لاین وجود دارد")

      let sortOrder = body.sortOrder
      if (sortOrder === undefined) {
        const [max] = await tx
          .select({ n: sql<number>`coalesce(max(${cats.sortOrder}), -1)::int` })
          .from(cats)
          .where(eq(cats.lineId, body.lineId))
        sortOrder = (max?.n ?? -1) + 1
      }

      const [inserted] = await tx
        .insert(cats)
        .values({
          tenantId: session.tid,
          name: body.name,
          lineId: body.lineId,
          parentId: null,
          sortOrder,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "service_categories",
        entityId: inserted.id,
        diff: { name: body.name, lineId: body.lineId, sortOrder },
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
