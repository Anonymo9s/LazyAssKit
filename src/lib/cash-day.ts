// بستنِ صندوقِ روز (۲۰۲۶-۱۰-۰۵): تا روزِ کاریِ قبلی بسته نشده، صندوق روزِ تازه
// را باز نمی‌کند — تا پولِ دیروز در کشوی امروز ننشیند.
// Pure window helpers live in `cash-day-window.ts` (client-safe; no pg).
import { and, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { dayWindow } from "@/lib/appointment"
import { HttpError } from "@/lib/api-utils"
import {
  closeBucketVariance,
  closeReconcileBuckets,
  needsCloseVarianceReason,
} from "@/lib/cash-daily-close"
import {
  addDays,
  DESK_CASH_LOOKBACK_DAYS,
  isWithinDeskCashWindow,
} from "@/lib/cash-day-window"
import { tehranIsoDate, tehranMidnight } from "@/lib/date"
import { ACTIVE_FLOW_STATUSES, canCloseCashDay } from "@/lib/visit"

export {
  addDays,
  DESK_CASH_LOOKBACK_DAYS,
  deskCashWindowFloor,
  isWithinDeskCashWindow,
  prepaidForTill,
} from "@/lib/cash-day-window"

export {
  closeBucketVariance,
  closeReconcileBuckets,
  needsCloseVarianceReason,
}

/** Server: expected POS/transfer/unassigned for a Tehran day (cutover-aware). */
export async function cashDayCloseReconcileExpected(
  tx: Tx,
  day: string,
  tenantConfig?: unknown,
): Promise<{
  posExpected: number
  transferExpected: number
  unassigned: number
}> {
  const window = dayWindow(day)
  if (!window) throw new HttpError(400, "روز نامعتبر است")
  const rb = await receivedBetween(tx, window.from, window.to, { tenantConfig })
  return closeReconcileBuckets({
    byMethod: rb.byMethod,
    recordPaid: rb.recordPaid,
    prepaid: rb.prepaid,
  })
}

/**
 * گارد ثبت پول روی روزِ گذشته (ص0): منشی فقط داخل پنجرهٔ ۷روزه؛ مدیر آزاد.
 * دلیل برای هر ثبتِ دیرهنگام اجباری است. بسته بودن روز جدا چک می‌شود.
 */
export function assertDeskLateCashDay(input: {
  cashDay: string
  today: string
  manager: boolean
  lateReason: string | null | undefined
}): string {
  const { cashDay, today, manager, lateReason } = input
  if (cashDay > today) throw new HttpError(400, "روز صندوق نمی‌تواند در آینده باشد")
  if (cashDay === today) return ""
  const why = (lateReason ?? "").trim()
  if (!why || why.length > 2000) throw new HttpError(400, "دلیل ثبت دیرهنگام الزامی است")
  if (!manager && !isWithinDeskCashWindow(cashDay, today)) {
    throw new HttpError(403, "ثبت پول برای روزهای قدیمی‌تر از هفت روز فقط با دسترسی مدیر ممکن است")
  }
  return why
}

/**
 * ص5: when the target cash day is still closed, either require reopen (toggle OFF)
 * or allow a flagged late-entry (toggle ON / manager). Never mutates close rows.
 */
export async function resolveClosedDayWrite(input: {
  tx: Tx
  cashDay: string
  today: string
  manager: boolean
  lateEntryEnabled: boolean
  lateReason: string | null | undefined
  /** Already-normalized why from assertDeskLateCashDay (may be "" for today). */
  deskWhy: string
}): Promise<{ lateEntry: boolean; lateWhy: string }> {
  const { tx, cashDay, today, manager, lateEntryEnabled, lateReason, deskWhy } = input
  if (!(await isCashDayClosed(tx, cashDay))) return { lateEntry: false, lateWhy: deskWhy }
  if (!manager && !lateEntryEnabled) {
    throw new HttpError(409, "صندوق این روز بسته شده است؛ اول «بازکردن صندوق» را بزنید")
  }
  const why = deskWhy || (lateReason ?? "").trim()
  if (!why || why.length > 2000) {
    throw new HttpError(400, "دلیل ثبت دیرهنگام الزامی است")
  }
  if (!manager && !isWithinDeskCashWindow(cashDay, today)) {
    throw new HttpError(403, "ثبت پول برای روزهای قدیمی‌تر از هفت روز فقط با دسترسی مدیر ممکن است")
  }
  return { lateEntry: true, lateWhy: why }
}

export type LateAfterCloseDay = {
  day: string
  total: number
  byMethod: Record<"pos" | "cash" | "transfer" | "cheque" | "credit", number>
}

/**
 * Active ledger late-entry rows on still-closed days in the desk window,
 * posted after that day's close timestamp (ص4 snapshots stay frozen).
 */
export async function lateEntriesAfterPriorCloses(
  tx: Tx,
  today: string,
): Promise<LateAfterCloseDay[]> {
  const floor = addDays(today, -DESK_CASH_LOOKBACK_DAYS)
  const ledger = schema.cashLedgerEntries
  const closes = schema.cashDayCloses
  const rows = await tx.execute<{
    day: string
    method: string | null
    total: string
  }>(sql`
    select
      ${ledger.businessDay}::text as day,
      ${ledger.method}::text as method,
      coalesce(sum(case
        when ${ledger.kind} = 'refund' then -${ledger.amount}
        when ${ledger.kind} = 'payment' then ${ledger.amount}
        else 0
      end), 0)::text as total
    from ${ledger}
    inner join ${closes}
      on ${closes.day} = ${ledger.businessDay}
     and ${closes.reopenedAt} is null
    where ${ledger.lateEntry} = true
      and ${ledger.voidedAt} is null
      and ${ledger.businessDay} >= ${floor}
      and ${ledger.businessDay} <= ${today}
      and ${ledger.createdAt} > ${closes.createdAt}
    group by ${ledger.businessDay}, ${ledger.method}
    order by ${ledger.businessDay} desc
  `)
  const byDay = new Map<string, LateAfterCloseDay>()
  for (const r of rows.rows ?? []) {
    const day = r.day
    let entry = byDay.get(day)
    if (!entry) {
      entry = {
        day,
        total: 0,
        byMethod: { pos: 0, cash: 0, transfer: 0, cheque: 0, credit: 0 },
      }
      byDay.set(day, entry)
    }
    const n = Number(r.total) || 0
    entry.total += n
    if (r.method && r.method in entry.byMethod) {
      entry.byMethod[r.method as keyof LateAfterCloseDay["byMethod"]] += n
    }
  }
  return [...byDay.values()]
}

/** پنجرهٔ نگاه به عقب — صندوقِ بازِ کهنه‌تر از این را دیگر جلوی منشی نمی‌گذاریم */
const LOOKBACK_DAYS = 62

/** روزِ تهرانِ یک ستونِ `timestamptz` — همان `+03:30` ثابتِ `tehranIsoDate` */
const tehranDay = (column: unknown) => sql`((${column} at time zone 'UTC') + interval '210 minutes')::date`

/**
 * قدیمی‌ترین روزِ پیش از امروز که کارِ صندوقی داشته و هنوز بسته نشده؛ وگرنه `null`.
 *
 * شروع از روزِ بعد از آخرین بستن است. اگر هنوز هیچ روزی بسته نشده (اولین
 * استقرار)، فقط دیروز را می‌سنجد — وگرنه کلِ تاریخچهٔ قبل از این قابلیت
 * پشتِ دروازه می‌ماند.
 */
export async function openCashDay(tx: Tx, today = tehranIsoDate(new Date())): Promise<string | null> {
  const [last] = await tx
    .select({ day: schema.cashDayCloses.day })
    .from(schema.cashDayCloses)
    .orderBy(desc(schema.cashDayCloses.day))
    .limit(1)
  const floor = addDays(today, -LOOKBACK_DAYS)
  let start = last ? addDays(last.day, 1) : addDays(today, -1)
  if (start < floor) start = floor
  if (start >= today) return null
  const from = tehranMidnight(start)
  const to = tehranMidnight(today)
  const a = schema.appointments
  const p = schema.payments
  const pp = schema.packagePayments
  const r = schema.serviceRecords
  const rows = await tx.execute<{ day: string | null }>(sql`
    select min(d)::text as day from (
      select ${tehranDay(a.startsAt)} as d from ${a}
        where ${a.status} = 'done' and ${a.startsAt} >= ${from} and ${a.startsAt} < ${to}
      union all
      select ${tehranDay(p.createdAt)} from ${p} where ${p.createdAt} >= ${from} and ${p.createdAt} < ${to}
      union all
      select ${tehranDay(pp.createdAt)} from ${pp} where ${pp.createdAt} >= ${from} and ${pp.createdAt} < ${to}
      union all
      select ${tehranDay(r.performedAt)} from ${r} where ${r.performedAt} >= ${from} and ${r.performedAt} < ${to}
    ) x
    where d not in (
      select ${schema.cashDayCloses.day} from ${schema.cashDayCloses}
      where ${schema.cashDayCloses.reopenedAt} is null
    )
  `)
  return rows.rows?.[0]?.day ?? null
}

/**
 * قفلِ روزِ صندوق تا پایان تراکنش. پرداخت قفلِ اشتراکی می‌گیرد و بستن/بازکردن
 * قفلِ انحصاری؛ وگرنه پرداختی که «باز» خوانده بود بعد از بستن روز هم می‌نشست.
 */
export async function lockCashDay(tx: Tx, tenantId: string, day: string, shared: boolean) {
  const key = `${tenantId}:cashday:${day}`
  await tx.execute(
    shared
      ? sql`select pg_advisory_xact_lock_shared(hashtext(${key}))`
      : sql`select pg_advisory_xact_lock(hashtext(${key}))`,
  )
}

/** روز بسته = ردیف بستن هست و هنوز باز نشده (`reopened_at` خالی) */
export async function isCashDayClosed(tx: Tx, day: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: schema.cashDayCloses.id })
    .from(schema.cashDayCloses)
    .where(and(eq(schema.cashDayCloses.day, day), isNull(schema.cashDayCloses.reopenedAt)))
    .limit(1)
  return Boolean(row)
}

/**
 * گارد بستن صندوق: نوبت باز یا خدمت تأییدنشده → `409`.
 * ماندهٔ پرداخت‌نشده عمداً مانع نیست (v1.91 / تصمیم مالک ۲۰۲۶-۱۱-۲۰).
 */
export async function assertCashDayCloseable(tx: Tx, day: string): Promise<void> {
  const window = dayWindow(day)
  if (!window) throw new HttpError(400, "روز نامعتبر است")
  const a = schema.appointments
  const r = schema.serviceRecords
  const appts = await tx
    .select({ id: a.id, status: a.status })
    .from(a)
    .where(and(gte(a.startsAt, window.from), lt(a.startsAt, window.to)))
  const ids = appts.map((row) => row.id)
  const unconfirmedByAppt = new Map<string, number>()
  if (ids.length) {
    const rows = await tx
      .select({
        appointmentId: r.appointmentId,
        n: sql<string>`count(*)`,
      })
      .from(r)
      .where(and(inArray(r.appointmentId, ids), isNull(r.confirmedAt)))
      .groupBy(r.appointmentId)
    for (const row of rows) {
      if (row.appointmentId) unconfirmedByAppt.set(row.appointmentId, Number(row.n))
    }
  }
  const gate = appts.map((row) => ({
    status: row.status,
    unconfirmed: unconfirmedByAppt.get(row.id) ?? 0,
  }))
  if (canCloseCashDay(gate)) return
  const open = gate.filter((row) => (ACTIVE_FLOW_STATUSES as readonly string[]).includes(row.status)).length
  if (open > 0) {
    throw new HttpError(409, `هنوز ${open} نوبت باز است — اول ویزیت‌ها را تمام یا لغو کنید`)
  }
  throw new HttpError(409, "خدمت تأییدنشده مانده — اول پذیرش تأیید کند")
}

/**
 * لحظه‌ای که ردیفِ پولِ روزِ گذشته با آن ثبت می‌شود: ظهرِ تهرانِ همان روز.
 * دفترِ صندوق روز را با `created_at` می‌بُرد؛ زمانِ واقعیِ ثبت در ردیف حسابرسی می‌ماند.
 */
export function cashDayInstant(day: string): Date {
  return new Date(tehranMidnight(day).getTime() + 12 * 3_600_000)
}

export type MethodTotals = Record<"pos" | "cash" | "transfer" | "cheque" | "credit", number>

/**
 * دریافتیِ یک بازه به تفکیکِ روش (۲۰۲۶-۱۰-۱۱): پرداختِ نوبت و قسطِ دوره، هر دو
 * با `created_at` (روزِ صندوق)؛ استرداد منفی. پولِ ثبت‌شده روی خودِ رکوردِ خدمت و
 * پیش‌پرداختِ نوبت روش ندارند و جدا می‌آیند.
 */
export async function receivedBetween(
  tx: Tx,
  from: Date,
  to: Date,
  opts?: { cutover?: boolean; tenantConfig?: unknown },
): Promise<{ byMethod: MethodTotals; recordPaid: number; prepaid: number; received: number }> {
  const { isCashLedgerCutover, receivedBetweenLedger } = await import("@/lib/cash-ledger")
  const cutover = opts?.cutover ?? isCashLedgerCutover(opts?.tenantConfig)
  if (cutover) return receivedBetweenLedger(tx, from, to)

  const byMethod: MethodTotals = { pos: 0, cash: 0, transfer: 0, cheque: 0, credit: 0 }
  const p = schema.payments
  const pp = schema.packagePayments
  const [visitRows, pkgRows] = await Promise.all([
    tx
      .select({
        method: p.method,
        net: sql<string>`coalesce(sum(case when ${p.kind} = 'refund' then -${p.amount} else ${p.amount} end), 0)`,
      })
      .from(p)
      .where(and(gte(p.createdAt, from), lt(p.createdAt, to), inArray(p.kind, ["payment", "refund"])))
      .groupBy(p.method),
    tx
      .select({
        method: pp.method,
        net: sql<string>`coalesce(sum(case when ${pp.kind} = 'refund' then -${pp.amount} else ${pp.amount} end), 0)`,
      })
      .from(pp)
      .where(and(gte(pp.createdAt, from), lt(pp.createdAt, to)))
      .groupBy(pp.method),
  ])
  for (const r of [...visitRows, ...pkgRows]) if (r.method) byMethod[r.method] += Number(r.net)
  const r = schema.serviceRecords
  const a = schema.appointments
  const [[rec], [pre]] = await Promise.all([
    tx
      .select({ n: sql<string>`coalesce(sum(${r.paidAmount}), 0)` })
      .from(r)
      .where(and(gte(r.performedAt, from), lt(r.performedAt, to), isNull(r.patientPackageId))),
    tx
      .select({
        // Qualify appointments.* by name — drizzle `${a.id}` inside EXISTS
        // collapses to bare "id" and the deposit exclusion silently fails,
        // double-counting prepaid + deposit payment under cutover OFF.
        n: sql<string>`coalesce(sum(case
          when exists (
            select 1 from payments p
            where p.appointment_id = ${a}.id
              and p.kind = 'payment'
              and p.reference = 'deposit:' || ${a}.id::text
          ) then 0
          else ${a.prepaidAmount}
        end), 0)`,
      })
      .from(a)
      .where(and(gte(a.startsAt, from), lt(a.startsAt, to), ne(a.status, "canceled"))),
  ])
  const recordPaid = Number(rec?.n ?? 0)
  const prepaid = Number(pre?.n ?? 0)
  // چک و نسیه پولِ کشو نیستند — همان قاعدهٔ «دریافتی این روز»ِ صفحهٔ صندوق
  const received = byMethod.pos + byMethod.cash + byMethod.transfer + recordPaid + prepaid
  return { byMethod, recordPaid, prepaid, received }
}
