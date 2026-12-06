// پل دیتابیس به موتور خالص تسویه — کوئری دوره و صدا زدن computeSettlements.
// جدا از settlement.ts تا موتور بدون دیتابیس تست‌پذیر بماند.
import { and, eq, gt, gte, inArray, isNotNull, isNull, lt, max, min, or, sql, type SQL } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "./api-utils"
import { packageMoneyWindow } from "./package-money"
import {
  CLINIC_LASER_LINE_CODE,
  CLINIC_LASER_PROVIDER_NAME,
  pickClinicLaserProvider,
} from "./clinic-laser"
import {
  computeSettlements,
  deskReductions,
  packageSettlementAt,
  periodsBetween,
  type DeskVisit,
  type ProviderSettlement,
  type SettlementContract,
  type SettlementRecord,
} from "./settlement"

export async function computePeriod(tx: Tx, from: Date, to: Date): Promise<ProviderSettlement[]> {
  const records = schema.serviceRecords
  const rows = await tx
    .select({
      id: records.id,
      providerId: records.providerId,
      lineId: records.lineId,
      serviceCategory: schema.serviceCatalog.category,
      categoryId: schema.serviceCatalog.categoryId,
      locationContext: records.locationContext,
      performedAt: records.performedAt,
      amount: records.amount,
      discount: records.discount,
      discountShared: records.discountShared,
      discountClinic: records.discountClinic,
      appointmentId: records.appointmentId,
      // مالکیت مشتری دوباره لازم شد — نه برای کمیسیون ارجاع (که برچیده شد)، بلکه
      // برای قاعدهٔ «مشتریِ خودِ لاین، صددرصد»
      patientOriginLineId: schema.patients.originLineId,
    })
    .from(records)
    .innerJoin(schema.patients, eq(schema.patients.id, records.patientId))
    .innerJoin(schema.serviceCatalog, eq(schema.serviceCatalog.id, records.serviceId))
    // خدمتِ تأییدنشده هنوز ادعای پزشک است (v1.15) و وارد تسویه نمی‌شود؛
    // تأییدش در دورهٔ بسته را `confirm` با گاردِ دوره می‌بندد
    .where(and(gte(records.performedAt, from), lt(records.performedAt, to), isNotNull(records.confirmedAt)))

  // هزینه مصرفی هر رکورد با join روی همان محدوده دوره — نه لیست id (سقف ۶۵۵۳۵ پارامتر)
  const usages = schema.consumableUsages
  const costs = await tx
    .select({
      serviceRecordId: usages.serviceRecordId,
      // ::bigint از درایور رشته برمی‌گردد — پایین Number می‌شود
      total: sql<string>`round(sum(${usages.qty} * ${usages.costAtUse}))::bigint`,
    })
    .from(usages)
    .innerJoin(records, eq(records.id, usages.serviceRecordId))
    .where(and(gte(records.performedAt, from), lt(records.performedAt, to)))
    .groupBy(usages.serviceRecordId)
  const costByRecord = new Map(costs.map((c) => [c.serviceRecordId, Number(c.total)]))

  // فقط قراردادهای هم‌پوشان با دوره؛ ترتیب قطعی (موتور خودش هم گره‌گشایی قطعی دارد — دفاع دولایه)
  const contracts: SettlementContract[] = await tx
    .select()
    .from(schema.contracts)
    .where(
      and(
        lt(schema.contracts.effectiveFrom, to),
        or(isNull(schema.contracts.effectiveTo), gt(schema.contracts.effectiveTo, from)),
      ),
    )
    .orderBy(schema.contracts.effectiveFrom, schema.contracts.id)

  // لاین‌های دارای مالکیت مستقل — همان‌هایی که قاعدهٔ صددرصد رویشان اجرا می‌شود
  const owningLines = await tx
    .select({ id: schema.serviceLines.id })
    .from(schema.serviceLines)
    .where(eq(schema.serviceLines.ownsClients, true))
  const owningLineIds = new Set(owningLines.map((l) => l.id))

  const categoryTree = await tx
    .select({
      id: schema.serviceCategories.id,
      parentId: schema.serviceCategories.parentId,
      lineId: schema.serviceCategories.lineId,
      name: schema.serviceCategories.name,
      sortOrder: schema.serviceCategories.sortOrder,
    })
    .from(schema.serviceCategories)

  // واحد لیزر کلینیک (LAZ-68) — تسویه بدون پرچم «بدون قرارداد»
  const laserLines = await tx
    .select({ id: schema.serviceLines.id })
    .from(schema.serviceLines)
    .where(eq(schema.serviceLines.code, CLINIC_LASER_LINE_CODE))
  const clinicOwnedProviderIds = new Set<string>()
  for (const ll of laserLines) {
    const laserProviders = await tx
      .select({
        id: schema.providers.id,
        name: schema.providers.name,
        lineId: schema.providers.lineId,
      })
      .from(schema.providers)
      .where(eq(schema.providers.lineId, ll.id))
    const unit = pickClinicLaserProvider(laserProviders, ll.id)
    if (unit) clinicOwnedProviderIds.add(unit.id)
    else {
      // Fallback: any provider still named واحد لیزر if line filter missed
      const named = laserProviders.filter((p) => p.name.trim() === CLINIC_LASER_PROVIDER_NAME)
      if (named.length === 1) clinicOwnedProviderIds.add(named[0].id)
    }
  }

  const desk = await deskByRecord(tx, from, to)
  const engineRecords: SettlementRecord[] = rows.map((r) => ({
    ...r,
    consumableCost: costByRecord.get(r.id) ?? 0,
    deskDiscount: desk.get(r.id) ?? 0,
  }))
  return computeSettlements(
    [...engineRecords, ...(await packageMoneyRecords(tx, from, to))],
    contracts,
    from,
    to,
    owningLineIds,
    categoryTree,
    clinicOwnedProviderIds,
  )
}

/**
 * پولِ دریافتیِ دوره به‌عنوان «رکوردِ» تسویه (تصمیم مالک ۲۰۲۶-۱۰-۱۱): هر قسطِ
 * دوره در ماهِ دریافت به نامِ ارائه‌دهندهٔ مسئولِ آن دوره (`packages.provider_id`)
 * و با قراردادِ او حساب می‌شود؛ استرداد منفی است. جلسه‌های دوره مبلغ ندارند، پس
 * پولِ دوره یک‌بار و فقط همین‌جا شمرده می‌شود. دورهٔ بی‌مسئول سهمِ کلینیک است
 * (`providerId` خالی). چک و نسیهٔ بی‌سررسید در این پنجره نمی‌آیند؛ با سررسید،
 * ماهِ سررسید را می‌بینند نه ماهِ دریافت را.
 */
export async function packageMoneyRecords(tx: Tx, from: Date, to: Date): Promise<SettlementRecord[]> {
  const pp = schema.packagePayments
  const rows = await tx
    .select({
      id: pp.id,
      kind: pp.kind,
      method: pp.method,
      dueDate: pp.dueDate,
      amount: pp.amount,
      performedAt: pp.createdAt,
      providerId: schema.packages.providerId,
      lineId: schema.providers.lineId,
      patientOriginLineId: schema.patients.originLineId,
    })
    .from(pp)
    .innerJoin(schema.patientPackages, eq(schema.patientPackages.id, pp.patientPackageId))
    .innerJoin(schema.packages, eq(schema.packages.id, schema.patientPackages.packageId))
    .leftJoin(schema.providers, eq(schema.providers.id, schema.packages.providerId))
    .innerJoin(schema.patients, eq(schema.patients.id, schema.patientPackages.patientId))
    .where(packageMoneyWindow(from, to))
  const out: SettlementRecord[] = []
  for (const r of rows) {
    const at = packageSettlementAt({
      method: r.method,
      kind: r.kind,
      createdAt: r.performedAt,
      dueDate: r.dueDate,
    })
    if (!at) continue
    out.push({
      id: r.id,
      providerId: r.providerId,
      lineId: r.lineId ?? "",
      patientOriginLineId: r.patientOriginLineId,
      serviceCategory: null,
      locationContext: null,
      performedAt: at,
      amount: r.kind === "refund" ? -r.amount : r.amount,
      discount: 0,
      consumableCost: 0,
    })
  }
  return out
}

/**
 * سهمِ هر رکورد از تخفیف و استردادِ صندوقِ نوبتش (`deskReductions`). نوبت‌ها
 * با زیرکوئری روی همان دوره انتخاب می‌شوند، نه لیست `id` (سقف پارامتر).
 * همهٔ رکوردهای نوبت (حتی تأییدنشده) در تناسب می‌آیند تا سهمِ هر رکورد با
 * تأییدِ بعدیِ رکوردِ دیگر عوض نشود.
 */
export async function deskByRecord(tx: Tx, from: Date, to: Date): Promise<Map<string, number>> {
  const records = schema.serviceRecords
  const inPeriod = sql`(select appointment_id from service_records where performed_at >= ${from} and performed_at < ${to} and appointment_id is not null)`
  const [recs, pays, appts] = await Promise.all([
    tx
      .select({
        id: records.id,
        appointmentId: records.appointmentId,
        amount: records.amount,
        discount: records.discount,
        paidAmount: records.paidAmount,
        patientPackageId: records.patientPackageId,
      })
      .from(records)
      .where(sql`${records.appointmentId} in ${inPeriod}`),
    tx
      .select({ appointmentId: schema.payments.appointmentId, kind: schema.payments.kind, amount: schema.payments.amount })
      .from(schema.payments)
      .where(sql`${schema.payments.appointmentId} in ${inPeriod}`),
    tx
      .select({ id: schema.appointments.id, prepaid: schema.appointments.prepaidAmount })
      .from(schema.appointments)
      .where(sql`${schema.appointments.id} in ${inPeriod}`),
  ])
  const visits = new Map<string, DeskVisit>()
  for (const a of appts) visits.set(a.id, { prepaid: a.prepaid, records: [], payments: [] })
  for (const r of recs)
    visits.get(r.appointmentId!)?.records.push({
      id: r.id,
      net: r.amount - r.discount,
      paidAmount: r.paidAmount,
      fromPackage: r.patientPackageId !== null,
    })
  for (const p of pays) visits.get(p.appointmentId)?.payments.push(p)
  const out = new Map<string, number>()
  for (const v of visits.values()) if (v.payments.length) for (const [id, n] of deskReductions(v)) out.set(id, n)
  return out
}

/**
 * جمعِ تخفیف و استردادِ صندوق روی خدمت‌های **تأییدشدهٔ** یک بازه — همان عددی
 * که تسویه از سهم کلینیک کم می‌کند. داشبورد مدیر درآمدِ سرجمع را با آن می‌سازد.
 */
export async function deskTotal(tx: Tx, from: Date, to: Date): Promise<number> {
  const desk = await deskByRecord(tx, from, to)
  if (!desk.size) return 0
  const records = schema.serviceRecords
  const rows = await tx
    .select({ id: records.id })
    .from(records)
    .where(and(gte(records.performedAt, from), lt(records.performedAt, to), isNotNull(records.confirmedAt)))
  return rows.reduce((s, r) => s + (desk.get(r.id) ?? 0), 0)
}

/** خدمت‌های تأییدنشدهٔ دوره — تسویه نمی‌شمردشان، پس بستنِ دوره باید منتظرشان بماند */
export async function unconfirmedIn(tx: Tx, from: Date, to: Date): Promise<number> {
  const records = schema.serviceRecords
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(records)
    .where(and(gte(records.performedAt, from), lt(records.performedAt, to), isNull(records.confirmedAt)))
  return row?.n ?? 0
}

/**
 * دوره‌های **بستهٔ** درگیر با یک بازه. گاردِ مشترکِ همهٔ مسیرهایی که ورودیِ
 * محاسبهٔ تسویه را عوض می‌کنند (`v1.39`).
 *
 * چرا لازم است: بستن دوره فقط عددها را در `settlements` ثابت می‌کند. اگر
 * ورودی‌ها بعدش عوض شوند، `GET` تا لحظهٔ `reopen` همان عددِ ثبت‌شده را می‌دهد
 * ولی بعد از بازکردن، محاسبهٔ زنده عددِ دیگری می‌سازد — بی‌آنکه ردی بماند.
 * تا `v1.38` این چک فقط در دو مسیرِ `service-records` دستی کپی شده بود و
 * ویرایشِ **نرخ قرارداد** کاملاً آزاد بود.
 */
export async function closedPeriodsIn(tx: Tx, from: Date, to: Date): Promise<string[]> {
  const periods = periodsBetween(from, to)
  if (!periods.length) return []
  const rows = await tx
    .select({ period: schema.settlements.period })
    .from(schema.settlements)
    .where(
      and(
        inArray(schema.settlements.period, periods),
        eq(schema.settlements.status, "closed"),
      ),
    )
  return [...new Set(rows.map((r) => r.period))]
}

/** همان گارد، به شکلِ «یا رد کن»: هر مسیرِ نوشتنِ مالی همین یک خط را می‌زند */
export async function assertPeriodsOpen(tx: Tx, from: Date, to: Date): Promise<void> {
  // قفلِ **اشتراکی** روی همان کلیدی که `close` انحصاری می‌گیرد: بدون آن، نوشتنی
  // که «باز» دیده و هم‌زمان با بستن commit می‌شود، بیرون از عددِ ثبت‌شده می‌ماند
  const periods = periodsBetween(from, to)
  if (periods.length) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(current_setting('app.tenant_id') || ':' || p)) from unnest(string_to_array(${periods.join(",")}, ',')) as p order by p`)
  }
  const closed = await closedPeriodsIn(tx, from, to)
  if (closed.length)
    throw new HttpError(
      409,
      `دوره ${closed.sort().join(" و ")} بسته شده — برای تغییر در آن، اول دوره را باز کنید`,
    )
}

/**
 * گارد برای ورودی‌هایی که تاریخ ندارند ولی تسویه زنده می‌خواندشان — دستهٔ خدمت و
 * لاین مالک بیمار. بازه، دورهٔ خدمت‌های ثبت‌شدهٔ متأثر است؛ بدون رکورد، چیزی
 * برای خراب‌شدن نیست
 */
export async function assertRecordPeriodsOpen(tx: Tx, affected: SQL): Promise<void> {
  const records = schema.serviceRecords
  const [range] = await tx
    .select({ from: min(records.performedAt), to: max(records.performedAt) })
    .from(records)
    .where(affected)
  if (range?.from && range.to) await assertPeriodsOpen(tx, range.from, range.to)
}
