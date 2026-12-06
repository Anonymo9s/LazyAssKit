import { and, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { serviceCreateSchema } from "@/lib/schemas"

const services = schema.serviceCatalog
const cats = schema.serviceCategories

/**
 * کاتالوگ خدمات برای فرم ثبت خدمت لازم است — همه نقش‌ها می‌خوانند.
 *
 * **پیش‌فرض فقط خدمت فعال است** تا هیچ فرمی خدمت بایگانی‌شده را نچیند؛ خدمتِ
 * لاینِ بایگانی‌شده هم بیرون می‌ماند، وگرنه بایگانی‌کردن لاین بی‌اثر می‌شد.
 * `?all=1` همه را می‌دهد و مالِ دو جاست: صفحهٔ مدیریت خدمات، و هر جایی که
 * باید **نام** یک خدمتِ ثبت‌شدهٔ قدیمی را پیدا کند (مثل صفحهٔ ویزیت).
 * `?stats=1` شمارِ ثبت خدمت را برای رتبه‌بندی انتخاب‌گر برمی‌گرداند.
 */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const line = params.get("line")
  if (line && !z.uuid().safeParse(line).success) return jsonError(400, "لاین نامعتبر است")
  const all = params.get("all") === "1"
  const stats = params.get("stats") === "1"

  const rows = await withTenant(session.tid, (tx) => {
    const usageCount = stats
      ? sql<number>`(select count(*)::int from ${schema.serviceRecords} sr where sr.service_id = ${services.id})`.as(
          "usage_count",
        )
      : sql<number>`0`.as("usage_count")
    const query = tx
      .select({
        id: services.id,
        tenantId: services.tenantId,
        lineId: services.lineId,
        name: services.name,
        category: services.category,
        categoryId: services.categoryId,
        pricingModel: services.pricingModel,
        defaultPrice: services.defaultPrice,
        durationMin: services.durationMin,
        touchUpDays: services.touchUpDays,
        repeatDays: services.repeatDays,
        active: services.active,
        createdAt: services.createdAt,
        updatedAt: services.updatedAt,
        /** لاینِ بایگانی‌شده — صفحهٔ مدیریت باید بداند چرا خدمت انتخاب‌شدنی نیست */
        lineActive: schema.serviceLines.active,
        usageCount,
      })
      .from(services)
      .innerJoin(schema.serviceLines, eq(schema.serviceLines.id, services.lineId))
    return query
      .where(
        and(
          line ? eq(services.lineId, line) : undefined,
          all ? undefined : and(eq(services.active, true), eq(schema.serviceLines.active, true)),
        ),
      )
      .orderBy(services.name, services.id)
  })
  return NextResponse.json(rows)
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = serviceCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // FK از RLS عبور می‌کند — وجود لاین صریح و داخل تنانت چک می‌شود
      const [line] = await tx
        .select({ id: schema.serviceLines.id, active: schema.serviceLines.active })
        .from(schema.serviceLines)
        .where(eq(schema.serviceLines.id, body.lineId))
        .limit(1)
      if (!line) throw new HttpError(400, "لاین پیدا نشد")
      // خدمتِ تازه روی لاینِ بایگانی‌شده همان لحظه نامرئی می‌شد
      if (!line.active) throw new HttpError(400, "لاین بایگانی شده است")

      let category = body.category ?? null
      let categoryId = body.categoryId === undefined ? null : body.categoryId
      if (categoryId) {
        const [cat] = await tx
          .select({ id: cats.id, name: cats.name, lineId: cats.lineId })
          .from(cats)
          .where(eq(cats.id, categoryId))
          .limit(1)
        if (!cat) throw new HttpError(400, "دسته پیدا نشد")
        if (cat.lineId && cat.lineId !== body.lineId) {
          throw new HttpError(400, "دسته باید متعلق به همان لاین خدمت باشد")
        }
        // متن تخت = نام برگ برای تسویه؛ `category` صریح فقط وقتی categoryId نیست
        category = cat.name
      } else if (body.categoryId === null) {
        categoryId = null
      }

      const [inserted] = await tx
        .insert(services)
        .values({
          lineId: body.lineId,
          name: body.name,
          pricingModel: body.pricingModel,
          defaultPrice: body.defaultPrice,
          tenantId: session.tid,
          category,
          categoryId,
          durationMin: body.durationMin ?? null,
          touchUpDays: body.touchUpDays ?? null,
          repeatDays: body.repeatDays ?? null,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "service_catalog",
        entityId: inserted.id,
        diff: body,
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
