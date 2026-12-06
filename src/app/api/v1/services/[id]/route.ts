import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { pgCode } from "@/lib/patient-code"
import { servicePatchSchema } from "@/lib/schemas"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"

const services = schema.serviceCatalog
const cats = schema.serviceCategories

/** جابه‌جایی خدمت بین لاین‌ها تاریخچه و تسویه را خراب می‌کند */
const IMMUTABLE = ["lineId"] as const

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const body = await request.json().catch(() => null)
    if (body && typeof body === "object" && IMMUTABLE.some((k) => k in body)) {
      return jsonError(400, "لاین خدمت پس از ساخت قابل تغییر نیست")
    }

    const parsed = servicePatchSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(services).where(eq(services.id, id)).limit(1)
        if (!current) throw new HttpError(404, "خدمت پیدا نشد")

        const patch = { ...parsed.data }
        if (patch.categoryId !== undefined) {
          if (patch.categoryId === null) {
            patch.category = patch.category === undefined ? null : patch.category
          } else {
            const [cat] = await tx
              .select({ id: cats.id, name: cats.name, lineId: cats.lineId })
              .from(cats)
              .where(eq(cats.id, patch.categoryId))
              .limit(1)
            if (!cat) throw new HttpError(400, "دسته پیدا نشد")
            if (cat.lineId && cat.lineId !== current.lineId) {
              throw new HttpError(400, "دسته باید متعلق به همان لاین خدمت باشد")
            }
            patch.category = cat.name
          }
        }

        // دسته، قراردادِ تسویه را انتخاب می‌کند؛ ماهِ بسته نباید با آن عوض شود
        const nextCategory = patch.category === undefined ? current.category : patch.category
        if (nextCategory !== current.category) {
          await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.serviceId, id))
        }

        const [updated] = await tx
          .update(services)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(services.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "service_catalog",
          entityId: id,
          diff: diffOf(current, patch),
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

/**
 * حذف خدمت. **بدون ستون `active` و بدون حذف نرم**: خدمتی که یک‌بار در نوبت یا
 * خدمتِ ثبت‌شده یا دوره به کار رفته، `FK` جلوی حذفش را می‌گیرد و همان درست است —
 * پاک‌کردنش تاریخچه و تسویه را دروغ می‌کرد. پیام باید بگوید **چرا** نشد، وگرنه
 * کاربر فکر می‌کند دکمه خراب است. اگر روزی «بازنشسته‌کردن خدمت» لازم شد، آن یک
 * ستون `active` است، نه حذف.
 */
export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    try {
      const removed = await withTenant(session.tid, async (tx) => {
        // نسخهٔ مصرف **مالِ خودِ خدمت** است و با آن می‌رود؛ بدون این، خدمتی که
        // فقط نسخه دارد و هرگز ثبت نشده هم حذف‌نشدنی می‌شد. بقیهٔ ارجاع‌ها
        // (نوبت، خدمتِ ثبت‌شده، دوره، سرنخ) عمداً جلوی حذف را می‌گیرند
        await tx
          .delete(schema.serviceRecipes)
          .where(eq(schema.serviceRecipes.serviceId, id))
        const [row] = await tx.delete(services).where(eq(services.id, id)).returning()
        if (!row) throw new HttpError(404, "خدمت پیدا نشد")
        await logAudit(tx, session, {
          action: "delete",
          entity: "service_catalog",
          entityId: id,
          diff: row,
        })
        return row
      })
      return NextResponse.json(removed)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      // `drizzle` خطای درایور را در `cause` می‌پیچد؛ چکِ تک‌لایه `23503` را نمی‌بیند
      const code = pgCode(error) ?? pgCode((error as { cause?: unknown }).cause)
      if (code === "23503") {
        return jsonError(
          409,
          "این خدمت در نوبت یا خدمتِ ثبت‌شده یا دوره به کار رفته و حذف‌شدنی نیست",
        )
      }
      throw error
    }
  },
  ["management"],
)
