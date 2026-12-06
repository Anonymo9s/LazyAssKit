import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { customFieldEntity, customFieldType } from "@/db/schema"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"

const defs = schema.customFieldDefs

const entitySchema = z.enum(customFieldEntity.enumValues)

const OPTION_TYPES = ["select", "multiselect"] as const

const createSchema = z
  .object({
    entity: entitySchema,
    key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
    label: z.string().trim().min(1),
    fieldType: z.enum(customFieldType.enumValues),
    options: z.array(z.string().trim().min(1)).min(1).optional(),
    required: z.boolean().default(false),
  })
  .refine(
    (b) => OPTION_TYPES.includes(b.fieldType as (typeof OPTION_TYPES)[number]) === (b.options !== undefined),
    { path: ["options"], error: "گزینه‌ها فقط و حتماً برای نوع «انتخابی» لازم است" },
  )

/** هر نقش واردشده‌ای می‌تواند تعریف‌ها را بخواند؛ فقط مدیریت غیرفعال‌ها را هم می‌بیند */
export const GET = withAuth(async (request, { session }) => {
  const parsed = entitySchema.safeParse(new URL(request.url).searchParams.get("entity"))
  if (!parsed.success) return jsonError(400, "پارامتر entity نامعتبر است")

  const scope = eq(defs.entity, parsed.data)
  const where = session.role === "management" ? scope : and(scope, eq(defs.active, true))

  const rows = await withTenant(session.tid, (tx) =>
    tx.select().from(defs).where(where).orderBy(defs.createdAt, defs.id),
  )
  return NextResponse.json(rows)
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = createSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  // خطا داخل تراکنش throw می‌شود (نه return) تا rollback شود — الگو در HttpError
  try {
    const row = await withTenant(session.tid, async (tx) => {
      // ponytail: بررسی تکراری‌بودن قبل از insert — روی جدول ایندکس یکتای
      // (tenant, entity, key) نداریم، پس در همزمانی شدید ممکن است رد شود؛
      // اگر لازم شد، unique index در migration اضافه شود.
      const dup = await tx
        .select({ id: defs.id })
        .from(defs)
        .where(and(eq(defs.entity, body.entity), eq(defs.key, body.key)))
        .limit(1)
      if (dup.length) throw new HttpError(409, "این کلید برای این موجودیت قبلاً تعریف شده است")

      const [inserted] = await tx
        .insert(defs)
        .values({ ...body, tenantId: session.tid, options: body.options ?? null })
        .returning()
      // ردِ ممیزی (فاز ۵) — تعریفِ فیلد شکلِ دادهٔ همهٔ پرونده‌ها را عوض می‌کند
      await logAudit(tx, session, { action: "create", entity: "custom_field_def", entityId: inserted.id, diff: inserted })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
