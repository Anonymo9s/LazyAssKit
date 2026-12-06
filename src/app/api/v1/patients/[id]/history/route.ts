import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { ownerScope } from "@/lib/scope"
import { visitTotals } from "@/lib/visit"

const records = schema.serviceRecords
const past = schema.pastServices
const services = schema.serviceCatalog
const providers = schema.providers
const lines = schema.serviceLines
const patients = schema.patients
const appts = schema.appointments

/** نوبتی که هنوز «قرار است بیفتد» — لغو و غیبت و تمام‌شده جزوش نیستند */
const UPCOMING_STATUSES = ["booked", "confirmed", "arrived", "in_visit"] as const

/**
 * تاریخچه خدمات یک بیمار — کامل، شامل خدمات بین-لاینی.
 * مبنای دید نقش «لاین» مالکیت بیمار است (لاین مبدأ)، نه لاین تک‌تک رکوردها:
 * بیمارِ لاین خودش را با کل تاریخچه می‌بیند؛ بیمار لاین دیگر و استخر مشترک
 * (`origin_line_id` خالی) را اصلاً نمی‌بیند.
 * (تاریخچه ناقصِ بی‌علامت بدتر از ندیدن است — پرونده بالینی است.)
 */
export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const data = await withTenant(session.tid, async (tx) => {
      const rows = await tx
        .select({
          id: records.id,
          patientId: records.patientId,
          serviceId: records.serviceId,
          serviceName: services.name,
          providerId: records.providerId,
          providerName: providers.name,
          lineId: records.lineId,
          lineCode: lines.code,
          lineName: lines.name,
          performedAt: records.performedAt,
          amount: records.amount,
          discount: records.discount,
          paidAmount: records.paidAmount,
          paymentMethod: records.paymentMethod,
          // جلسهٔ دوره `paidAmount = 0` دارد چون پولش هنگام خرید گرفته شده —
          // بدون این فیلد، از خدمت پرداخت‌نشده جدا نمی‌شد
          patientPackageId: records.patientPackageId,
          appointmentId: records.appointmentId,
          custom: records.custom,
        })
        .from(records)
        .innerJoin(services, eq(services.id, records.serviceId))
        .innerJoin(providers, eq(providers.id, records.providerId))
        .innerJoin(lines, eq(lines.id, records.lineId))
        .innerJoin(patients, eq(patients.id, records.patientId))
        .where(and(eq(records.patientId, id), ownerScope(session, patients.originLineId)))
        .orderBy(desc(records.performedAt), records.id)

      // «نوبت بعدی» کارت `1e`. نزدیک‌ترین نوبتِ پیشِ‌رو — نه آخرین مراجعه.
      // همان‌جا هم می‌آید تا پروندهٔ بیمار یک درخواست بماند.
      const [upcoming] = await tx
        .select({
          id: appts.id,
          startsAt: appts.startsAt,
          status: appts.status,
          serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then 'مراجع خود لاین' end, ${appts.note}, 'نوبت')`,
          providerName: providers.name,
        })
        .from(appts)
        .leftJoin(services, eq(services.id, appts.serviceId))
        .leftJoin(providers, eq(providers.id, appts.providerId))
        .innerJoin(patients, eq(patients.id, appts.patientId))
        .where(
          and(
            eq(appts.patientId, id),
            gte(appts.startsAt, new Date()),
            inArray(appts.status, [...UPCOMING_STATUSES]),
            ownerScope(session, patients.originLineId),
          ),
        )
        .orderBy(asc(appts.startsAt), appts.id)
        .limit(1)

      // خدماتِ پیش از راه‌اندازی (`past_services`) — از اکسل‌های دستی کلینیک.
      // جدا از `rows` برمی‌گردد و نه ویرایش می‌شود نه حذف: سندِ کاغذیِ گذشته
      // است، نه رکوردی که این سامانه ساخته باشد. ارائه‌دهنده‌اش هم گاهی متنی
      // است که هیچ ردیفی در `providers` ندارد.
      const pastRows = await tx
        .select({
          id: past.id,
          // `date` را درایور `pg` به `Date`ی در timezone اجراکننده تبدیل می‌کند و
          // آن‌وقت روزِ نمایش‌داده‌شده به منطقهٔ زمانی مرورگر بند است. متنِ خام
          // این ابهام را از بین می‌برد: روز همان روزی است که در دفتر نوشته شده.
          performedOn: sql<string>`to_char(${past.performedOn}, 'YYYY-MM-DD')`,
          providerName: past.providerName,
          lineName: lines.name,
          serviceName: services.name,
          serviceText: past.serviceText,
          amount: past.amount,
          discount: past.discount,
          paidAmount: past.paidAmount,
          paymentMethod: past.paymentMethod,
          source: past.source,
          custom: past.custom,
        })
        .from(past)
        .leftJoin(lines, eq(lines.id, past.lineId))
        .leftJoin(services, eq(services.id, past.serviceId))
        .innerJoin(patients, eq(patients.id, past.patientId))
        .where(and(eq(past.patientId, id), ownerScope(session, patients.originLineId)))
        .orderBy(desc(past.performedOn), past.id)

      /**
       * بدهیِ خدمت‌ها (فاز ۲) — با **همان** معادلهٔ صندوق (`visitTotals`)، نه
       * `amount − discount − paidAmount` روی رکورد. آن فرمول پرداخت، تخفیف و
       * استردادِ صندوق (`payments`) و پیش‌پرداختِ نوبت را نمی‌دید، پس بیماری که
       * پای صندوق کامل پرداخته بود بدهکار نشان داده می‌شد.
       * رکوردِ بی‌نوبت دفتر صندوق ندارد و همان `net − paidAmount` می‌ماند.
       */
      const apptIds = [...new Set(rows.map((r) => r.appointmentId).filter((a): a is string => a !== null))]
      const [apptRows, payRows] = apptIds.length
        ? await Promise.all([
            tx
              .select({ id: appts.id, prepaid: appts.prepaidAmount })
              .from(appts)
              .where(inArray(appts.id, apptIds)),
            tx
              .select({
                appointmentId: schema.payments.appointmentId,
                kind: schema.payments.kind,
                amount: schema.payments.amount,
              })
              .from(schema.payments)
              .where(inArray(schema.payments.appointmentId, apptIds)),
          ])
        : [[], []]
      let serviceDebt = 0
      for (const a of apptRows) {
        serviceDebt += visitTotals({
          prepaidAmount: a.prepaid,
          services: rows
            .filter((r) => r.appointmentId === a.id)
            .map((r) => ({
              amount: r.amount,
              discount: r.discount,
              paidAmount: r.paidAmount,
              fromPackage: r.patientPackageId !== null,
            })),
          payments: payRows.filter((p) => p.appointmentId === a.id),
        }).remaining
      }
      for (const r of rows)
        if (r.appointmentId === null && r.patientPackageId === null)
          serviceDebt += Math.max(0, r.amount - r.discount - r.paidAmount)

      return { rows, pastRows, upcoming: upcoming ?? null, serviceDebt }
    })
    return NextResponse.json(data)
  },
  // همان فهرست مسیر والد (`patients/[id]/route.ts`) که فهرست نقش ندارد، یعنی
  // `sales` هم می‌خواندش. `sales` عمداً اینجاست: فروش دوره کار کارشناس فروش
  // است (`POST /patient-packages`) و از داخل همین پرونده انجام می‌شود، پس
  // بدون این، «بیماران» در منوی فروش بود و کلیک روی هر ردیف صفحهٔ سفید می‌داد.
  ["management", "secretary", "line", "sales"],
)
