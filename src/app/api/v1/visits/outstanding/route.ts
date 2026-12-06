// بدهی‌های تسویه‌نشدهٔ روزهای قبل (v1.30).
//
// صندوق فقط «امروز» را می‌دید؛ بیماری که با بدهی رفته بود و فردا برمی‌گشت هیچ
// جایی برای دیدن یا گرفتن پولش نبود. این مسیر ویزیت‌های `done`ِ ۹۰ روز اخیر
// (به‌جز امروز) را با همان معادلهٔ `visitTotals` می‌دهد و فقط ردیف‌های
// باقی‌مانده‌دار را برمی‌گرداند. `POST /payments` روی نوبتِ هر روزی کار می‌کند،
// پس گرفتن پول همان ریل همیشگی صندوق است.
import { and, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { dayWindow } from "@/lib/appointment"
import { jsonError, withAuth } from "@/lib/api-utils"
import { tehranIsoDate } from "@/lib/date"
import { visitTotals } from "@/lib/visit"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog
const providers = schema.providers
const records = schema.serviceRecords
const payments = schema.payments

/** بدهیِ کهنه‌تر از این پنجره دیگر «صف صندوق» نیست، کارِ حسابداری است */
const LOOKBACK_DAYS = 90

export const GET = withAuth(async (_request, { session }) => {
  const window = dayWindow(tehranIsoDate(new Date()))
  if (!window) return jsonError(500, "پنجرهٔ روز ساخته نشد")
  const from = new Date(window.from.getTime() - LOOKBACK_DAYS * 86_400_000)

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select({
        id: appts.id,
        startsAt: appts.startsAt,
        endsAt: appts.endsAt,
        status: appts.status,
        prepaidAmount: appts.prepaidAmount,
        patientId: patients.id,
        patientName: patients.name,
        patientCode: patients.code,
        patientPhone: patients.phone,
        serviceId: services.id,
        serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then 'مراجع خود لاین' end, ${appts.note}, 'نوبت')`,
        providerId: appts.providerId,
        providerName: providers.name,
      })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .leftJoin(providers, eq(providers.id, appts.providerId))
      // فقط `done`: نوبتِ باز هنوز در جریان روز خودش است، لغوشده هم بدهی نیست
      .where(
        and(eq(appts.status, "done"), gte(appts.startsAt, from), lt(appts.startsAt, window.from)),
      )
      .orderBy(appts.startsAt)

    const ids = rows.map((r) => r.id)
    const [recordRows, paymentRows] = ids.length
      ? await Promise.all([
          tx
            .select({
              appointmentId: records.appointmentId,
              amount: records.amount,
              discount: records.discount,
              paidAmount: records.paidAmount,
              patientPackageId: records.patientPackageId,
              confirmedAt: records.confirmedAt,
            })
            .from(records)
            .where(inArray(records.appointmentId, ids)),
          tx
            .select({
              id: payments.id,
              appointmentId: payments.appointmentId,
              kind: payments.kind,
              method: payments.method,
              amount: payments.amount,
              createdAt: payments.createdAt,
            })
            .from(payments)
            .where(inArray(payments.appointmentId, ids))
            .orderBy(payments.createdAt),
        ])
      : [[], []]

    /**
     * خدمتِ بی‌نوبت با بدهی (فاز ۲) — تا امروز در صندوق هیچ‌جا دیده نمی‌شد.
     * امروزش هم می‌آید، چون فهرستِ روز فقط نوبت‌ها را دارد. پرداخت روی این ردیف
     * با `serviceRecordId` می‌رود و سرور نوبتش را می‌سازد (`attachWalkIn`).
     */
    const walkIns = await tx
      .select({
        id: records.id,
        performedAt: records.performedAt,
        amount: records.amount,
        discount: records.discount,
        paidAmount: records.paidAmount,
        confirmedAt: records.confirmedAt,
        patientId: patients.id,
        patientName: patients.name,
        patientCode: patients.code,
        patientPhone: patients.phone,
        serviceId: services.id,
        serviceName: services.name,
        providerId: providers.id,
        providerName: providers.name,
      })
      .from(records)
      .innerJoin(patients, eq(patients.id, records.patientId))
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .where(
        and(
          isNull(records.appointmentId),
          isNull(records.patientPackageId),
          gte(records.performedAt, from),
          gt(sql`${records.amount} - ${records.discount} - ${records.paidAmount}`, 0),
        ),
      )
      .orderBy(records.performedAt)
    const walkInRows = walkIns.map((w) => {
      const totals = visitTotals({
        services: [{ amount: w.amount, discount: w.discount, paidAmount: w.paidAmount, confirmed: w.confirmedAt !== null }],
        payments: [],
      })
      return {
        id: w.id,
        walkInRecordId: w.id,
        startsAt: w.performedAt.toISOString(),
        endsAt: w.performedAt.toISOString(),
        status: "done" as const,
        visitStartedAt: null,
        visitEndedAt: null,
        restricted: false,
        patient: { id: w.patientId, name: w.patientName, code: w.patientCode, phone: w.patientPhone },
        service: { id: w.serviceId, name: w.serviceName },
        provider: { id: w.providerId, name: w.providerName },
        prepaidAmount: 0,
        records: [],
        payments: [],
        totals,
      }
    })

    const apptRows = rows.flatMap((r) => {
      const totals = visitTotals({
        prepaidAmount: r.prepaidAmount,
        services: recordRows
          .filter((x) => x.appointmentId === r.id)
          .map((x) => ({
            amount: x.amount,
            discount: x.discount,
            paidAmount: x.paidAmount,
            fromPackage: x.patientPackageId !== null,
            confirmed: x.confirmedAt !== null,
          })),
        payments: paymentRows
          .filter((x) => x.appointmentId === r.id)
          .map((x) => ({ kind: x.kind, amount: x.amount })),
      })
      if (totals.remaining === 0) return []
      return [
        {
          id: r.id,
          startsAt: r.startsAt.toISOString(),
          endsAt: r.endsAt.toISOString(),
          status: r.status,
          visitStartedAt: null,
          visitEndedAt: null,
          restricted: false,
          patient: { id: r.patientId, name: r.patientName, code: r.patientCode, phone: r.patientPhone },
          service: { id: r.serviceId, name: r.serviceName },
          provider: r.providerId ? { id: r.providerId, name: r.providerName } : null,
          prepaidAmount: r.prepaidAmount,
          records: [],
          // ریل صندوق «پرداخت‌های قبلی» را نشان می‌دهد — برای بدهی کهنه لازم‌تر است
          payments: paymentRows
            .filter((x) => x.appointmentId === r.id)
            .map((x) => ({
              id: x.id,
              kind: x.kind,
              method: x.method,
              amount: x.amount,
              createdAt: x.createdAt.toISOString(),
            })),
          totals,
        },
      ]
    })
    return [...apptRows, ...walkInRows]
  })

  return NextResponse.json(
    { rows: result },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
  // صندوق‌داری کار مدیریت و منشی است — «لاین» و «فروش» صندوق ندارند
}, ["management", "secretary"])
