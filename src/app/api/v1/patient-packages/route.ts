// فروش دوره به بیمار و فهرست دوره‌های او (CONTRACTS §2 `patient_packages`).
// جلسهٔ دوره مبلغ ندارد؛ درآمد و تسویه از پولِ دریافتی در ماهِ دریافت می‌آید.
// LAZ-69: تخفیف فروش (shared/clinic) فقط منشی یا مدیر؛ پیش‌فرض markdown = shared.
import { and, count, desc, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { lockPaymentRequest, paymentRequest } from "@/lib/payment-request"
import { logAudit } from "@/lib/audit"
import { canGrantDiscount } from "@/lib/discount-auth"
import { itemsRemaining, packageSalePrice, totalSessions, type PackageItem } from "@/lib/package"
import { assertPatientFileAllowsClinical } from "@/lib/patient-file-guard"
import { patientPackageCreateSchema } from "@/lib/schemas"
import { ownerScope, ownerWriteScope } from "@/lib/scope"

const patientPackages = schema.patientPackages
const packages = schema.packages
const services = schema.serviceCatalog
const patients = schema.patients
const records = schema.serviceRecords

const listColumns = {
  id: patientPackages.id,
  patientId: patientPackages.patientId,
  patientName: patients.name,
  packageId: patientPackages.packageId,
  packageName: packages.name,
  // مسئولِ دوره (v2.00) — خالی یعنی پولش تماماً سهم کلینیک است
  providerId: packages.providerId,
  providerName: schema.providers.name,
  // snapshot فروش، نه قیمت امروزِ کاتالوگ — دورهٔ فروخته‌شده با تغییر کاتالوگ تکان نمی‌خورد
  sessionsTotal: patientPackages.sessionsAtSale,
  itemsAtSale: patientPackages.itemsAtSale,
  price: patientPackages.priceAtSale,
  discountShared: patientPackages.discountShared,
  discountClinic: patientPackages.discountClinic,
  paidAmount: patientPackages.paidAmount,
  // لغو دوره (فاز ۶) — رابط برچسب می‌زند و بدهی را صفر می‌گیرد
  canceledAt: patientPackages.canceledAt,
  cancelReason: patientPackages.cancelReason,
  createdAt: patientPackages.createdAt,
}

/** `?patient=` اجباری نیست ولی معمولاً از پروندهٔ بیمار می‌آید */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  // اجباری است: بدون آن این مسیر همهٔ دوره‌های مستأجر را بی‌صفحه‌بندی می‌کشید.
  // هر دو مصرف‌کننده (پروندهٔ بیمار و فرم ثبت خدمت) بیمار را می‌دانند.
  const patient = params.get("patient")
  if (!patient || !z.uuid().safeParse(patient).success) return jsonError(400, "بیمار نامعتبر است")
  // فقط دوره‌های دارای جلسهٔ مانده — فرم ثبت خدمت همین را می‌خواهد
  const onlyOpen = params.get("open") === "1"

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select(listColumns)
      .from(patientPackages)
      .innerJoin(packages, eq(packages.id, patientPackages.packageId))
      .leftJoin(schema.providers, eq(schema.providers.id, packages.providerId))
      // دید نقش «لاین» مثل بقیهٔ پرونده: مبنا مالکیت بیمار
      .innerJoin(patients, eq(patients.id, patientPackages.patientId))
      .where(
        and(ownerScope(session, patients.originLineId), eq(patientPackages.patientId, patient)),
      )
      .orderBy(desc(patientPackages.createdAt), patientPackages.id)
    if (!rows.length) return []

    // مصرف از شمردن **خودِ رکوردهای خدمت** می‌آید، نه از یک شمارنده — پس
    // شمارنده و واقعیت هرگز از هم جدا نمی‌افتند (v1.16)
    const used = await tx
      .select({
        patientPackageId: records.patientPackageId,
        serviceId: records.serviceId,
        n: count(),
      })
      .from(records)
      .where(inArray(records.patientPackageId, rows.map((r) => r.id)))
      .groupBy(records.patientPackageId, records.serviceId)

    const names = new Map(
      (
        await tx
          .select({ id: services.id, name: services.name })
          .from(services)
      ).map((s) => [s.id, s.name]),
    )

    return rows.map((r) => {
      const sold = (r.itemsAtSale as PackageItem[]) ?? []
      const usedByService: Record<string, number> = {}
      for (const u of used) if (u.patientPackageId === r.id) usedByService[u.serviceId] = u.n
      const items = itemsRemaining(sold, usedByService).map((i) => ({
        ...i,
        serviceName: names.get(i.serviceId) ?? "خدمت حذف‌شده",
      }))
      return {
        ...r,
        // دورهٔ قدیمی نام ندارد؛ نامش را از تنها خدمتش می‌گیرد
        packageName: r.packageName ?? items[0]?.serviceName ?? "دوره",
        items,
        sessionsUsed: items.reduce((s, i) => s + i.used, 0),
        remaining: items.reduce((s, i) => s + i.remaining, 0),
      }
    })
  })

  // دورهٔ لغوشده «باز» نیست حتی اگر جلسه مانده باشد
  return NextResponse.json(result.filter((r) => !onlyOpen || (r.remaining > 0 && !r.canceledAt)))
}, ["management", "secretary", "line", "sales"])

export const POST = withAuth(async (request, { session }) => {
  const parsed = patientPackageCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    // حفاظتِ تکرارِ فروش (فاز ۵) — همان سرآیندِ `Idempotency-Key`ِ قسط‌ها؛ هش
    // شناسهٔ فروشنده را هم دارد چون این جدول `created_by` ندارد
    const retry = paymentRequest(request, { ...body, by: session.uid })
    const row = await withTenant(session.tid, async (tx) => {
      if (retry) {
        await lockPaymentRequest(tx, session.tid, "package-sale", retry.key)
        const [previous] = await tx
          .select()
          .from(patientPackages)
          .where(eq(patientPackages.requestKey, retry.key))
          .limit(1)
        if (previous) {
          if (previous.requestHash !== retry.hash)
            throw new HttpError(409, "این شناسه درخواست قبلاً برای فروش دیگری استفاده شده است")
          return previous
        }
      }
      // بیمار با lineScope خوانده می‌شود: نقش «لاین» به بیمار لاین دیگر دوره نمی‌فروشد
      const [patient] = await tx
        .select({ id: patients.id, fileStatus: patients.fileStatus })
        .from(patients)
        .where(and(eq(patients.id, body.patientId), ownerWriteScope(session, patients.originLineId)))
        .limit(1)
      if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
      // فروش دوره روی پروندهٔ نیمه‌باز قفل است (LAZ-36)
      assertPatientFileAllowsClinical(patient)

      const [pkg] = await tx
        .select({ id: packages.id, price: packages.price })
        .from(packages)
        .where(eq(packages.id, body.packageId))
        .limit(1)
      if (!pkg) throw new HttpError(400, "دوره پیدا نشد")
      // قلم‌ها هنگام فروش `snapshot` می‌شوند (v1.16): ویرایش بعدیِ کاتالوگ
      // دورهٔ نیمه‌مصرف را عقب‌گرد نمی‌کند، همان قاعدهٔ قیمت و تعداد جلسه
      const items = await tx
        .select({ serviceId: schema.packageItems.serviceId, sessions: schema.packageItems.sessions })
        .from(schema.packageItems)
        .where(eq(schema.packageItems.packageId, body.packageId))
      if (!items.length) throw new HttpError(400, "این دوره هیچ خدمتی ندارد")
      // LAZ-69: markdown via shared/clinic (default untyped cut → shared).
      // Secretary + manager may discount; sales/provider cannot.
      const priced = packageSalePrice({
        catalog: pkg.price,
        offered: body.price,
        discountShared: body.discountShared,
        discountClinic: body.discountClinic,
        canDiscount: canGrantDiscount(session),
      })
      if (!priced.ok) throw new HttpError(priced.status, priced.error)
      const { price, discountShared, discountClinic } = priced

      // دوره با دریافتیِ صفر شروع می‌شود (v2.00) — پول فقط از مسیرِ قسط با روزِ صندوقش
      const [inserted] = await tx
        .insert(patientPackages)
        .values({
          tenantId: session.tid,
          patientId: body.patientId,
          packageId: body.packageId,
          paidAmount: 0,
          priceAtSale: price,
          discountShared,
          discountClinic,
          sessionsAtSale: totalSessions(items),
          itemsAtSale: items,
          requestKey: retry?.key ?? null,
          requestHash: retry?.hash ?? null,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "patient_package",
        entityId: inserted.id,
        diff: {
          ...body,
          catalogPrice: pkg.price,
          price,
          discountShared,
          discountClinic,
          // Explicit actor for discount audit (LAZ-67)
          discountedBy: discountShared + discountClinic > 0 ? session.uid : null,
        },
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
    throw error
  }
},
// `sales` هم می‌فروشد: فروش دوره دقیقاً کار کارشناس فروش است (همان منطق قرارداد #9
// که در فاز ۴ برای ثبت نوبت هم اعمال شد)
["management", "secretary", "sales"])
