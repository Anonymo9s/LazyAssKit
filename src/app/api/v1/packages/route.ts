// کاتالوگ دوره‌ها (CONTRACTS §2 `packages` بعلاوهٔ `package_items`) — تعریف دوره، نه فروشش.
//
// از `v1.16` یک دوره **چند خدمت** دارد. منبع حقیقت `package_items` است؛
// `packages.service_id` و `sessions_total` فقط برای دوره‌های قدیمی مانده‌اند.
import { asc, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { totalSessions } from "@/lib/package"
import { packageCreateSchema } from "@/lib/schemas"

const packages = schema.packages
const packageItems = schema.packageItems
const services = schema.serviceCatalog
const lines = schema.serviceLines

/** فرم فروش دوره و فرم ثبت خدمت هر دو لازمش دارند — همه نقش‌ها می‌خوانند */
export const GET = withAuth(async (request, { session }) => {
  const rows = await withTenant(session.tid, async (tx) => {
    const heads = await tx
      .select({
        id: packages.id,
        name: packages.name,
        price: packages.price,
        providerId: packages.providerId,
        legacyServiceName: services.name,
      })
      .from(packages)
      .leftJoin(services, eq(services.id, packages.serviceId))
      .orderBy(asc(packages.createdAt), packages.id)
    if (!heads.length) return []

    const items = await tx
      .select({
        packageId: packageItems.packageId,
        serviceId: packageItems.serviceId,
        serviceName: services.name,
        lineCode: lines.code,
        sessions: packageItems.sessions,
      })
      .from(packageItems)
      .innerJoin(services, eq(services.id, packageItems.serviceId))
      .innerJoin(lines, eq(lines.id, services.lineId))
      .where(inArray(packageItems.packageId, heads.map((h) => h.id)))
      .orderBy(asc(services.name))

    return heads.map((h) => {
      const own = items.filter((i) => i.packageId === h.id)
      return {
        id: h.id,
        // دورهٔ قدیمی نام ندارد؛ نامش همان نام خدمتش است
        name: h.name ?? h.legacyServiceName ?? "دوره",
        price: h.price,
        providerId: h.providerId,
        items: own.map((i) => ({
          serviceId: i.serviceId,
          serviceName: i.serviceName,
          lineCode: i.lineCode,
          sessions: i.sessions,
        })),
        sessionsTotal: totalSessions(own.map((i) => ({ serviceId: i.serviceId, sessions: i.sessions }))),
      }
    })
  })
  return NextResponse.json(rows)
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = packageCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // FK از RLS عبور می‌کند — وجود خدمت‌ها صریح داخل تنانت چک می‌شود
      const ids = body.items.map((i) => i.serviceId)
      const found = await tx
        .select({ id: services.id, active: services.active, lineActive: schema.serviceLines.active })
        .from(services)
        .innerJoin(schema.serviceLines, eq(schema.serviceLines.id, services.lineId))
        .where(inArray(services.id, ids))
      if (found.length !== ids.length) throw new HttpError(400, "خدمت پیدا نشد")
      // دورهٔ **تازه** روی خدمتِ بایگانی‌شده یعنی فروشِ چیزی که دیگر ارائه
      // نمی‌شود (v1.38) — دوره‌های فروخته‌شدهٔ قدیمی دست‌نخورده می‌مانند
      if (found.some((s) => !s.active || !s.lineActive)) {
        throw new HttpError(400, "خدمت بایگانی‌شده در دورهٔ تازه نمی‌آید")
      }

      // FK از RLS عبور می‌کند — ارائه‌دهنده باید داخل همین مستأجر باشد
      if (body.providerId) {
        const [pv] = await tx
          .select({ id: schema.providers.id })
          .from(schema.providers)
          .where(eq(schema.providers.id, body.providerId))
          .limit(1)
        if (!pv) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
      }
      const [inserted] = await tx
        .insert(packages)
        .values({ tenantId: session.tid, name: body.name, price: body.price, providerId: body.providerId ?? null })
        .returning()
      await tx.insert(packageItems).values(
        body.items.map((i) => ({
          tenantId: session.tid,
          packageId: inserted.id,
          serviceId: i.serviceId,
          sessions: i.sessions,
        })),
      )
      await logAudit(tx, session, {
        action: "create",
        entity: "package",
        entityId: inserted.id,
        diff: body,
      })
      return { ...inserted, items: body.items }
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
