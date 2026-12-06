// هشدارهای سبک مدیریت برای LazyAss Keeper و داشبورد.
import { and, count, eq, gte, isNull, lt, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { withAuth } from "@/lib/api-utils"
import { CLINIC_LASER_LINE_CODE, pickClinicLaserProvider } from "@/lib/clinic-laser"
import { tehranIsoDate, tehranMidnight } from "@/lib/date"
import { isAutoSmsEnabled } from "@/lib/sms-auto"

const records = schema.serviceRecords
const appts = schema.appointments
const contracts = schema.contracts
const tenants = schema.tenants

type Alert = { id: string; severity: "warn" | "info"; title: string; detail: string; href?: string }

export const GET = withAuth(async (_request, { session }) => {
  const day = tehranIsoDate(new Date())
  const start = tehranMidnight(day)
  const end = new Date(start.getTime() + 86_400_000)
  const tomorrowStart = end
  const tomorrowEnd = new Date(end.getTime() + 86_400_000)

  const alerts = await withTenant(session.tid, async (tx) => {
    const out: Alert[] = []

    const [heavyDiscount] = await tx
      .select({ n: count() })
      .from(records)
      .where(
        and(
          gte(records.performedAt, start),
          lt(records.performedAt, end),
          sql`${records.amount} > 0`,
          sql`${records.discount} * 100 >= ${records.amount} * 20`,
        ),
      )
    if ((heavyDiscount?.n ?? 0) > 0) {
      out.push({
        id: "discount-high",
        severity: "warn",
        title: "تخفیف زیاد امروز",
        detail: `${heavyDiscount!.n} خدمت با تخفیف حداقل ۲۰٪`,
        href: "/cash",
      })
    }

    const todayByProvider = await tx
      .select({ providerId: records.providerId, n: count() })
      .from(records)
      .where(and(gte(records.performedAt, start), lt(records.performedAt, end)))
      .groupBy(records.providerId)

    if (todayByProvider.length > 0) {
      const active = await tx
        .select({ providerId: contracts.providerId })
        .from(contracts)
        .where(
          and(
            lt(contracts.effectiveFrom, end),
            or(isNull(contracts.effectiveTo), sql`${contracts.effectiveTo} > ${start}`),
          ),
        )
      const covered = new Set(active.map((r) => r.providerId))
      // واحد لیزر کلینیک عمداً بی‌قرارداد است (LAZ-68) — هشدار «بدون قرارداد» نزند
      const clinicOwned = new Set<string>()
      const laserLines = await tx
        .select({ id: schema.serviceLines.id })
        .from(schema.serviceLines)
        .where(eq(schema.serviceLines.code, CLINIC_LASER_LINE_CODE))
      for (const ll of laserLines) {
        const onLine = await tx
          .select({
            id: schema.providers.id,
            name: schema.providers.name,
            lineId: schema.providers.lineId,
          })
          .from(schema.providers)
          .where(eq(schema.providers.lineId, ll.id))
        const unit = pickClinicLaserProvider(onLine, ll.id)
        if (unit) clinicOwned.add(unit.id)
      }
      const bare = todayByProvider.filter(
        (r) => r.providerId && !covered.has(r.providerId) && !clinicOwned.has(r.providerId),
      )
      const bareN = bare.reduce((s, r) => s + Number(r.n), 0)
      if (bareN > 0) {
        out.push({
          id: "service-without-contract",
          severity: "warn",
          title: "خدمت بدون قرارداد فعال",
          detail: `${bareN} خدمت امروز از ${bare.length} ارائه‌دهنده بدون قرارداد`,
          href: "/contracts",
        })
      }
    }

    const [unreminded] = await tx
      .select({ n: count() })
      .from(appts)
      .where(
        and(
          gte(appts.startsAt, tomorrowStart),
          lt(appts.startsAt, tomorrowEnd),
          eq(appts.remindSms, true),
          sql`not exists (
            select 1 from sms_outbox o
            where o.appointment_id = ${appts.id}
              and o.kind = 'appointment_reminder'
          )`,
        ),
      )
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    if ((unreminded?.n ?? 0) > 0 && isAutoSmsEnabled(tenant?.config, "appointment_reminder")) {
      out.push({
        id: "tomorrow-unreminded",
        severity: "info",
        title: "نوبت فردا بدون پیامک یادآوری",
        detail: `${unreminded!.n} نوبت با یادآوری روشن هنوز در صف پیامک نیست`,
        href: "/flow",
      })
    }

    return out
  })

  return NextResponse.json({ day, alerts })
}, ["management"])
