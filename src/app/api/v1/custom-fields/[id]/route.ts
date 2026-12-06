import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"

const defs = schema.customFieldDefs

/** key/entity/fieldType بعد از ساخت تغییرناپذیرند — تغییر نوع، مقادیر ذخیره‌شده را خراب می‌کند */
const IMMUTABLE = ["key", "entity", "fieldType"] as const

const OPTION_TYPES = ["select", "multiselect"]

const patchSchema = z
  .object({
    label: z.string().trim().min(1).optional(),
    options: z.array(z.string().trim().min(1)).min(1).optional(),
    required: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { error: "حداقل یک فیلد برای ویرایش لازم است" })

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const body = await request.json().catch(() => null)
    if (body && typeof body === "object" && IMMUTABLE.some((k) => k in body)) {
      return jsonError(400, "کلید، موجودیت و نوع فیلد پس از ساخت قابل تغییر نیستند")
    }

    const parsed = patchSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(defs).where(eq(defs.id, id)).limit(1)
        if (!current) throw new HttpError(404, "فیلد سفارشی پیدا نشد")

        // options فقط برای نوع انتخابی معنا دارد؛ همان قاعده POST
        if (parsed.data.options && !OPTION_TYPES.includes(current.fieldType)) {
          throw new HttpError(400, "گزینه‌ها فقط برای فیلد از نوع «انتخابی» مجاز است")
        }

        const [updated] = await tx
          .update(defs)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(defs.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "custom_field_def",
          entityId: id,
          diff: diffOf(current, parsed.data),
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
