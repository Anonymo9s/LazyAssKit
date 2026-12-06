// خدمت‌های تأییدنشده — خوراک صفحهٔ «تأییدها» و نشان کنار منو (v1.17).
//
// عمداً یک مسیر برای هر دو: شمارنده همان فهرست است و دو مسیر یعنی دو جای
// نگه‌داری برای یک کوئری.
import { and, asc, count, eq, gte, isNull, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { dayWindow } from "@/lib/appointment"
import { jsonError, withAuth } from "@/lib/api-utils"
import { tehranIsoDate } from "@/lib/date"

const records = schema.serviceRecords
const services = schema.serviceCatalog
const providers = schema.providers
const patients = schema.patients

/**
 * `?day=` پیش‌فرض امروز. `?scope=backlog` روزهای **گذشته** را می‌دهد — همان
 * عقب‌ماندگی‌ای که فقط مدیریت می‌تواند تأییدش کند.
 */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const backlog = params.get("scope") === "backlog"
  const dayParam = params.get("day") ?? tehranIsoDate(new Date())
  const window = dayWindow(dayParam)
  if (!window) return jsonError(400, "روز نامعتبر است (YYYY-MM-DD)")

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: records.id,
        appointmentId: records.appointmentId,
        performedAt: records.performedAt,
        amount: records.amount,
        discount: records.discount,
        serviceName: services.name,
        providerName: providers.name,
        patientId: patients.id,
        patientName: patients.name,
        patientCode: patients.code,
      })
      .from(records)
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .innerJoin(patients, eq(patients.id, records.patientId))
      .where(
        and(
          isNull(records.confirmedAt),
          backlog
            ? lt(records.performedAt, window.from)
            : and(gte(records.performedAt, window.from), lt(records.performedAt, window.to)),
        ),
      )
      .orderBy(asc(records.performedAt), records.id),
  )

  // عقب‌ماندگی روزهای گذشته هم در **نشان منو** شمرده می‌شود، وگرنه بدهیِ
  // تأییدنشدهٔ دیروز پشت یک نشان خالی پنهان می‌ماند
  const backlogCount = backlog
    ? rows.length
    : (
        await withTenant(session.tid, (tx) =>
          tx
            .select({ n: count() })
            .from(records)
            .where(and(isNull(records.confirmedAt), lt(records.performedAt, window.from))),
        )
      )[0]?.n ?? 0

  // نام بیمار دارد و به نقشِ نشست وابسته است
  return NextResponse.json(
    { day: dayParam, count: rows.length, backlogCount, rows },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
}, ["management", "secretary"])
