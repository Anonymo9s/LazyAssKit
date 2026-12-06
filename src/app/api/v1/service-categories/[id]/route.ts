import { and, eq, ne } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { serviceCategoryPatchSchema } from "@/lib/schemas"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"

const cats = schema.serviceCategories
const lines = schema.serviceLines
const services = schema.serviceCatalog

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const parsed = serviceCategoryPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(cats).where(eq(cats.id, id)).limit(1)
        if (!current) throw new HttpError(404, "دسته پیدا نشد")

        const nextLine = body.lineId === undefined ? current.lineId : body.lineId
        const nextName = body.name === undefined ? current.name : body.name

        if (body.lineId !== undefined) {
          const [line] = await tx
            .select({ id: lines.id })
            .from(lines)
            .where(eq(lines.id, body.lineId))
            .limit(1)
          if (!line) throw new HttpError(400, "لاین پیدا نشد")
          // Changing line while services still point here would mix lines — refuse
          const [used] = await tx
            .select({ id: services.id })
            .from(services)
            .where(eq(services.categoryId, id))
            .limit(1)
          if (used && body.lineId !== current.lineId) {
            throw new HttpError(409, "ابتدا خدمت‌های این دسته را جابه‌جا کنید")
          }
        }

        if (nextLine) {
          const [dup] = await tx
            .select({ id: cats.id })
            .from(cats)
            .where(and(eq(cats.lineId, nextLine), eq(cats.name, nextName), ne(cats.id, id)))
            .limit(1)
          if (dup) throw new HttpError(409, "دستهٔ هم‌نام روی این لاین وجود دارد")
        }

        if (body.name !== undefined && body.name !== current.name) {
          await assertRecordPeriodsOpen(tx, eq(services.categoryId, id))
        }

        const [updated] = await tx
          .update(cats)
          .set({
            name: body.name === undefined ? undefined : body.name,
            lineId: body.lineId === undefined ? undefined : body.lineId,
            parentId: body.parentId === undefined ? undefined : null,
            sortOrder: body.sortOrder === undefined ? undefined : body.sortOrder,
            updatedAt: new Date(),
          })
          .where(eq(cats.id, id))
          .returning()

        if (body.name !== undefined && body.name !== current.name) {
          await tx
            .update(services)
            .set({ category: body.name, updatedAt: new Date() })
            .where(eq(services.categoryId, id))
        }

        await logAudit(tx, session, {
          action: "update",
          entity: "service_categories",
          entityId: id,
          diff: diffOf(current, body),
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const removed = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(cats).where(eq(cats.id, id)).limit(1)
        if (!current) throw new HttpError(404, "دسته پیدا نشد")

        const [child] = await tx
          .select({ id: cats.id })
          .from(cats)
          .where(eq(cats.parentId, id))
          .limit(1)
        if (child) throw new HttpError(409, "ابتدا زیردسته‌ها را جابه‌جا یا حذف کنید")

        const [used] = await tx
          .select({ id: services.id })
          .from(services)
          .where(eq(services.categoryId, id))
          .limit(1)
        if (used) throw new HttpError(409, "خدمت‌هایی در این دسته هستند — اول جابه‌جایشان کنید")

        const [row] = await tx.delete(cats).where(eq(cats.id, id)).returning()
        await logAudit(tx, session, {
          action: "delete",
          entity: "service_categories",
          entityId: id,
          diff: row,
        })
        return row
      })
      return NextResponse.json(removed)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)
