import { eq, inArray, min } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { pgCode } from "@/lib/patient-code"
import { packagePatchSchema } from "@/lib/schemas"
import { assertPeriodsOpen } from "@/lib/settlement-db"

const packages = schema.packages
const packageItems = schema.packageItems

/**
 * ویرایش قیمت و تعداد جلسات آزاد است: از `migration 0009` هر فروش قیمت و تعداد
 * جلسات را در `patient_packages` snapshot می‌کند، پس تغییر کاتالوگ فقط روی
 * فروش‌های **بعدی** اثر دارد و دورهٔ نیمه‌مصرف دست‌نخورده می‌ماند.
 * (قبلاً `409` می‌داد چون snapshot نبود — تصمیم مالک 2026-08-09.)
 */
export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = packagePatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const { items, ...head } = body
        // FK از RLS عبور می‌کند — ارائه‌دهنده باید داخل همین مستأجر باشد
        if (head.providerId) {
          const [pv] = await tx
            .select({ id: schema.providers.id })
            .from(schema.providers)
            .where(eq(schema.providers.id, head.providerId))
            .limit(1)
          if (!pv) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
        }
        // مسئولِ دوره تسویهٔ همهٔ قسط‌های گذشتهٔ این دوره را جابه‌جا می‌کند، پس از
        // اولین قسط تا امروز هیچ دورهٔ تسویهٔ بسته‌ای نباید در میان باشد
        if (head.providerId !== undefined) {
          const pp = schema.packagePayments
          const [first] = await tx
            .select({ at: min(pp.createdAt) })
            .from(pp)
            .innerJoin(schema.patientPackages, eq(schema.patientPackages.id, pp.patientPackageId))
            .where(eq(schema.patientPackages.packageId, id))
          if (first?.at) await assertPeriodsOpen(tx, first.at, new Date())
        }
        const [updated] = await tx
          .update(packages)
          .set({ ...head, updatedAt: new Date() })
          .where(eq(packages.id, id))
          .returning()
        if (!updated) throw new HttpError(404, "دوره پیدا نشد")
        // آمدنِ `items` یعنی **جایگزینی کامل** قلم‌ها (همان الگوی نسخهٔ خدمت).
        // دورهٔ فروخته‌شده تکان نمی‌خورد چون قلم‌هایش هنگام فروش `snapshot` شده‌اند.
        if (items) {
          // همان چکِ ساخت (فاز ۵): خدمتِ ناموجود، مستأجرِ دیگر (FK از RLS عبور
          // می‌کند) یا بایگانی‌شده در دوره نمی‌نشیند
          const ids = items.map((i) => i.serviceId)
          const found = await tx
            .select({ id: schema.serviceCatalog.id, active: schema.serviceCatalog.active, lineActive: schema.serviceLines.active })
            .from(schema.serviceCatalog)
            .innerJoin(schema.serviceLines, eq(schema.serviceLines.id, schema.serviceCatalog.lineId))
            .where(inArray(schema.serviceCatalog.id, ids))
          if (found.length !== new Set(ids).size || new Set(ids).size !== ids.length)
            throw new HttpError(400, "خدمت پیدا نشد")
          if (found.some((f) => !f.active || !f.lineActive))
            throw new HttpError(400, "خدمت بایگانی‌شده در دوره نمی‌آید")
          await tx.delete(packageItems).where(eq(packageItems.packageId, id))
          await tx.insert(packageItems).values(
            items.map((i) => ({
              tenantId: session.tid,
              packageId: id,
              serviceId: i.serviceId,
              sessions: i.sessions,
            })),
          )
        }
        await logAudit(tx, session, {
          action: "update",
          entity: "package",
          entityId: id,
          diff: body,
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
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    try {
      const removed = await withTenant(session.tid, async (tx) => {
        // قلم‌ها به خودِ دوره وابسته‌اند و ارزش مستقل ندارند؛ فروش دوره از
        // `snapshot` می‌خواند، پس حذفشان تاریخچهٔ مالی را دست نمی‌زند
        await tx.delete(packageItems).where(eq(packageItems.packageId, id))
        const [row] = await tx.delete(packages).where(eq(packages.id, id)).returning()
        if (!row) throw new HttpError(404, "دوره پیدا نشد")
        await logAudit(tx, session, { action: "delete", entity: "package", entityId: id, diff: row })
        return row
      })
      return NextResponse.json(removed)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      // به بیماری فروخته شده — FK جلوی حذف را می‌گیرد و تاریخچه مالی حفظ می‌شود
      const code = pgCode(error) ?? pgCode((error as { cause?: unknown }).cause)
      if (code === "23503") return jsonError(409, "این دوره به بیمار فروخته شده و حذف‌شدنی نیست")
      throw error
    }
  },
  ["management"],
)
