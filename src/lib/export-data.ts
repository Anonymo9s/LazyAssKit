import { and, eq, gt, gte, inArray, isNull, lt, sql, type SQL, type SQLWrapper } from "drizzle-orm"
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core"
import { schema as s, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { tehranIsoDate } from "@/lib/date"
import { EXPORT_MAX_ROWS, SNAPSHOT_EXPORT_KEYS, type ExportKey } from "@/lib/export-options"
import { periodsBetween } from "@/lib/settlement"
import type { ExcelCell } from "@/lib/xlsx"

type Column = { title: string; value: SQLWrapper; kind: "text" | "number" | "date" | "label" }
type Table = PgTable & { id: AnyPgColumn; tenantId: AnyPgColumn; createdAt: AnyPgColumn }
const LABEL_COLUMNS = new Set(["نوع", "وضعیت", "مدل قیمت", "نوع قاعده", "منبع", "کانال", "اولویت", "روش", "جنسیت", "ثبت دیرهنگام", "ثبت پس از بستن"])
const c = (title: string, value: SQLWrapper, kind: Column["kind"] = LABEL_COLUMNS.has(title) ? "label" : "text"): Column => ({ title, value, kind })
const n = (title: string, value: SQLWrapper) => c(title, sql`${value}::text`, "number")
const d = (title: string, value: SQLWrapper) => c(`${title} (شمسی، تهران)`, value, "date")
const name = (table: Table & { name: AnyPgColumn }, foreign: SQLWrapper) => sql`(select ${table.name} from ${table} where ${table.id} = ${foreign})`
const patient = (foreign: SQLWrapper) => name(s.patients, foreign)
const service = (foreign: SQLWrapper) => name(s.serviceCatalog, foreign)
const provider = (foreign: SQLWrapper) => name(s.providers, foreign)
const line = (foreign: SQLWrapper) => name(s.serviceLines, foreign)
const define = (table: Table, columns: Column[], date: AnyPgColumn = table.createdAt) => ({ table, columns: [c("شناسه", table.id), ...columns], date })

/**
 * Fix A: money lives on appointment `payments`. Allocate that ledger across
 * sibling service_records by amount share so multi-service visits do not
 * repeat the full appointment total on every row. When every sibling amount is
 * 0 (deposit/zero-price rows), split equally — never assign the full ledger to
 * each row (that double-counted Aban by +25M on a 2-row appointment).
 */
const appointmentPaidTotal = sql`(
  select coalesce(sum(case
    when ${s.payments.kind} = 'payment' then ${s.payments.amount}
    when ${s.payments.kind} = 'refund' then -${s.payments.amount}
    else 0 end), 0)
  from ${s.payments}
  where ${s.payments.appointmentId} = ${s.serviceRecords.appointmentId}
)`
const appointmentAmountSum = sql`(
  select coalesce(sum(sr_sib.amount), 0)
  from service_records sr_sib
  where sr_sib.appointment_id = ${s.serviceRecords.appointmentId}
)`
const appointmentSrCount = sql`(
  select count(*)::int
  from service_records sr_sib
  where sr_sib.appointment_id = ${s.serviceRecords.appointmentId}
)`
const serviceRecordPaid = sql`case
  when ${s.serviceRecords.appointmentId} is null then ${s.serviceRecords.paidAmount}
  when ${appointmentAmountSum} > 0 then round((${appointmentPaidTotal})::numeric * ${s.serviceRecords.amount}::numeric / (${appointmentAmountSum})::numeric)
  when ${appointmentSrCount} > 0 then round((${appointmentPaidTotal})::numeric / (${appointmentSrCount})::numeric)
  else ${appointmentPaidTotal}
end`

/** Late-after-close: flagged late entry posted while day still closed, at/after close time. */
const lateAfterClose = sql`(
  ${s.cashLedgerEntries.lateEntry}
  and exists (
    select 1 from ${s.cashDayCloses} c
    where c.tenant_id = ${s.cashLedgerEntries.tenantId}
      and c.day = ${s.cashLedgerEntries.businessDay}
      and c.reopened_at is null
      and ${s.cashLedgerEntries.createdAt} >= c.created_at
  )
)`

const ledgerPatient = sql`coalesce(
  (select ${s.patients.name} from ${s.appointments}
    join ${s.patients} on ${s.patients.id} = ${s.appointments.patientId}
    where ${s.appointments.id} = ${s.cashLedgerEntries.appointmentId}),
  (select ${s.patients.name} from ${s.patientPackages}
    join ${s.patients} on ${s.patients.id} = ${s.patientPackages.patientId}
    where ${s.patientPackages.id} = ${s.cashLedgerEntries.patientPackageId}),
  (select ${s.patients.name} from ${s.serviceRecords}
    join ${s.patients} on ${s.patients.id} = ${s.serviceRecords.patientId}
    where ${s.serviceRecords.id} = ${s.cashLedgerEntries.serviceRecordId})
)`

const ledgerColumns: Column[] = [
  c("روز صندوق", s.cashLedgerEntries.businessDay, "date"),
  c("نوع", s.cashLedgerEntries.kind),
  c("روش", s.cashLedgerEntries.method),
  n("مبلغ (ریال)", s.cashLedgerEntries.amount),
  c("منبع", s.cashLedgerEntries.source),
  c("شناسه منبع", s.cashLedgerEntries.sourceId),
  c("بیمار", ledgerPatient),
  c("شناسه نوبت", s.cashLedgerEntries.appointmentId),
  c("شناسه دوره فروخته‌شده", s.cashLedgerEntries.patientPackageId),
  c("شناسه خدمت انجام‌شده", s.cashLedgerEntries.serviceRecordId),
  c("ثبت دیرهنگام", s.cashLedgerEntries.lateEntry),
  c("دلیل دیرهنگام", s.cashLedgerEntries.lateReason),
  c("ثبت پس از بستن", lateAfterClose),
  c("سررسید (میلادی)", s.cashLedgerEntries.dueDate),
  d("ثبت", s.cashLedgerEntries.createdAt),
]

const closesThin: Column[] = [
  c("روز صندوق", s.cashDayCloses.day, "date"),
  c("بسته‌شده توسط", name(s.users, s.cashDayCloses.closedBy)),
  d("زمان بستن", s.cashDayCloses.createdAt),
]

const closesEnriched: Column[] = [
  ...closesThin,
  n("مورد انتظار کارت‌خوان+نقد (ریال)", s.cashDayCloses.posExpected),
  n("برگه کارت‌خوان واردشده (ریال)", s.cashDayCloses.posEntered),
  n("اختلاف کارت‌خوان (ریال)", s.cashDayCloses.posVariance),
  n("مورد انتظار کارت‌به‌کارت (ریال)", s.cashDayCloses.transferExpected),
  n("کارت‌به‌کارت واردشده (ریال)", s.cashDayCloses.transferEntered),
  n("اختلاف کارت‌به‌کارت (ریال)", s.cashDayCloses.transferVariance),
  n("بدون روش (ریال)", s.cashDayCloses.unassignedAmount),
  c("دلیل اختلاف", s.cashDayCloses.varianceReason),
]

// Deliberate projection: never select *, custom JSON, credentials, clinical notes,
// SMS bodies, audit diffs, or provider tokens. Every lookup is also subject to RLS.
export const EXPORT_DATA = {
  // Manager-only export: full phone (Owner — no temporary mask regression).
  patients: define(s.patients, [c("کد پرونده", s.patients.code), c("شماره پرونده سابق", sql`${s.patients.custom}->>'file_no'`), c("نام", s.patients.name), c("تلفن", s.patients.phone), c("لاین مالک", line(s.patients.originLineId)), d("ایجاد", s.patients.createdAt)]),
  services: define(s.serviceCatalog, [c("خدمت", s.serviceCatalog.name), c("لاین", line(s.serviceCatalog.lineId)), c("دسته", s.serviceCatalog.category), c("مدل قیمت", s.serviceCatalog.pricingModel), n("قیمت پیش‌فرض (ریال)", s.serviceCatalog.defaultPrice), n("مدت (دقیقه)", s.serviceCatalog.durationMin), c("فعال", s.serviceCatalog.active)]),
  appointments: define(s.appointments, [c("بیمار", patient(s.appointments.patientId)), c("خدمت", service(s.appointments.serviceId)), c("مراجع خود لاین", s.appointments.ownLineClient), c("ارائه‌دهنده", provider(s.appointments.providerId)), d("شروع", s.appointments.startsAt), d("پایان", s.appointments.endsAt), c("وضعیت", s.appointments.status), n("پیش‌پرداخت (ریال)", s.appointments.prepaidAmount)], s.appointments.startsAt),
  inventory: define(s.consumableItems, [c("قلم", s.consumableItems.name), c("دسته", s.consumableItems.category), c("واحد مصرف", s.consumableItems.unit), n("موجودی (واحد مصرف)", s.consumableItems.stock), n("حداقل موجودی", s.consumableItems.minStock), n("هزینه واحد (ریال)", s.consumableItems.unitCost), c("واحد خرید", s.consumableItems.purchaseUnit), n("نسبت بسته", s.consumableItems.packRatio), c("محل", s.consumableItems.location)]),
  "stock-movements": define(s.stockMovements, [c("قلم", name(s.consumableItems, s.stockMovements.itemId)), c("نوع", s.stockMovements.kind), n("تغییر موجودی (واحد مصرف)", s.stockMovements.qty), n("قیمت خرید واحد (ریال)", s.stockMovements.unitPurchasePrice), c("تأمین‌کننده", s.stockMovements.supplier), d("ثبت", s.stockMovements.createdAt)]),
  "service-records": define(s.serviceRecords, [c("بیمار", patient(s.serviceRecords.patientId)), c("خدمت", service(s.serviceRecords.serviceId)), c("ارائه‌دهنده", provider(s.serviceRecords.providerId)), c("لاین", line(s.serviceRecords.lineId)), d("انجام", s.serviceRecords.performedAt), n("مبلغ (ریال)", s.serviceRecords.amount), n("تخفیف (ریال)", s.serviceRecords.discount), n("پرداخت ثبت‌شده (ریال)", serviceRecordPaid), d("تأیید", s.serviceRecords.confirmedAt)], s.serviceRecords.performedAt),
  payments: define(s.payments, [c("شناسه نوبت", s.payments.appointmentId), c("بیمار", patient(sql`(select ${s.appointments.patientId} from ${s.appointments} where ${s.appointments.id} = ${s.payments.appointmentId})`)), c("نوع", s.payments.kind), c("روش", s.payments.method), n("مبلغ (ریال)", s.payments.amount), c("سررسید (میلادی)", s.payments.dueDate), d("ثبت", s.payments.createdAt)]),
  "package-payments": define(s.packagePayments, [c("شناسه دوره فروخته‌شده", s.packagePayments.patientPackageId), c("بیمار", patient(sql`(select ${s.patientPackages.patientId} from ${s.patientPackages} where ${s.patientPackages.id} = ${s.packagePayments.patientPackageId})`)), n("مبلغ (ریال)", s.packagePayments.amount), c("نوع", s.packagePayments.kind), c("روش", s.packagePayments.method), d("ثبت", s.packagePayments.createdAt)]),
  /** Placeholder row shape for catalogue parity; real query built when excelLedger ON. */
  "cash-ledger": define(s.cashLedgerEntries, ledgerColumns, s.cashLedgerEntries.createdAt),
  "cash-day-closes": define(s.cashDayCloses, closesThin, s.cashDayCloses.createdAt),
  packages: define(s.packages, [c("نام دوره", sql`coalesce(${s.packages.name}, ${service(s.packages.serviceId)})`), n("قیمت (ریال)", s.packages.price), c("خدمات و تعداد جلسات", sql`(select string_agg(${s.serviceCatalog.name} || ' × ' || ${s.packageItems.sessions}::text, '، ' order by ${s.serviceCatalog.name}) from ${s.packageItems} join ${s.serviceCatalog} on ${s.serviceCatalog.id} = ${s.packageItems.serviceId} where ${s.packageItems.packageId} = ${s.packages.id})`), d("ایجاد", s.packages.createdAt)]),
  "patient-packages": define(s.patientPackages, [c("بیمار", patient(s.patientPackages.patientId)), c("نام دوره", name(s.packages, s.patientPackages.packageId)), n("قیمت زمان فروش (ریال)", s.patientPackages.priceAtSale), n("جلسات زمان فروش", s.patientPackages.sessionsAtSale), n("جلسات مصرف‌شده", s.patientPackages.sessionsUsed), n("پرداخت ثبت‌شده (ریال)", s.patientPackages.paidAmount), d("فروش", s.patientPackages.createdAt)]),
  contracts: define(s.contracts, [c("ارائه‌دهنده", provider(s.contracts.providerId)), c("نوع قاعده", s.contracts.ruleType), n("نرخ قرارداد", s.contracts.rate), n("اجاره (ریال)", s.contracts.rentAmount), c("دسته خدمت", s.contracts.serviceCategory), d("شروع", s.contracts.effectiveFrom), d("پایان", s.contracts.effectiveTo)], s.contracts.effectiveFrom),
  settlements: define(s.settlements, [c("ارائه‌دهنده", sql`coalesce(${provider(s.settlements.providerId)}, 'کلینیک')`), c("دوره مالی", s.settlements.period), n("ناخالص (ریال)", s.settlements.gross), n("مواد (ریال)", s.settlements.consumableCost), n("سهم کلینیک (ریال)", s.settlements.clinicShare), n("سهم ارائه‌دهنده (ریال)", s.settlements.providerShare), n("معرفی (ریال)", s.settlements.referralCommission), c("وضعیت", s.settlements.status)]),
  recalls: define(s.recalls, [c("بیمار", patient(s.recalls.patientId)), c("نوع", s.recalls.kind), c("وضعیت", s.recalls.state), c("اولویت", s.recalls.priority), c("مسئول", name(s.users, s.recalls.assigneeId)), d("سررسید", s.recalls.dueDate)], s.recalls.dueDate),
  leads: define(s.leads, [c("نام", s.leads.name), c("تلفن", s.leads.phone), c("منبع", s.leads.source), c("وضعیت", s.leads.status), c("خدمت", service(s.leads.serviceId)), c("لاین", line(s.leads.lineId)), c("مسئول", name(s.users, s.leads.ownerUserId)), c("منتقل به پذیرش", s.leads.forReception), d("تماس بعدی", s.leads.nextFollowUpAt), d("ایجاد", s.leads.createdAt)]),
  campaigns: define(s.campaigns, [c("کمپین", s.campaigns.name), c("کانال", s.campaigns.channel), d("شروع", s.campaigns.startsAt), d("پایان", s.campaigns.endsAt), n("هزینه (ریال)", s.campaigns.cost), n("اندازه مخاطب", s.campaigns.audienceSize), c("فعال", s.campaigns.active)], s.campaigns.startsAt),
  providers: define(s.providers, [c("کد", s.providers.code), c("نام", s.providers.name), c("لاین", line(s.providers.lineId)), c("نوع", s.providers.type)]),
  contacts: define(s.marketingContacts, [c("نام", s.marketingContacts.fullName), c("تلفن", s.marketingContacts.mobile), c("جنسیت", s.marketingContacts.gender), c("گروه سنی", s.marketingContacts.ageBand), c("منطقه", s.marketingContacts.zone), c("ناحیه", s.marketingContacts.region)]),
  lines: define(s.serviceLines, [c("کد", s.serviceLines.code), c("نام", s.serviceLines.name), c("مالکیت مشتری", s.serviceLines.ownsClients)]),
} satisfies Record<ExportKey, { table: Table; columns: Column[]; date: AnyPgColumn }>

export type ExportMode = { excelLedger?: boolean }

type Spec = { table: Table; columns: Column[]; date: AnyPgColumn }

function resolveSpec(key: ExportKey, mode: ExportMode): Spec {
  if (!mode.excelLedger) {
    if (key === "cash-ledger") {
      throw new HttpError(400, "این گزارش هنوز فعال نشده؛ از مدیر سیستم بخواهید روشنش کند")
    }
    return EXPORT_DATA[key]
  }
  if (key === "cash-ledger") {
    return define(s.cashLedgerEntries, ledgerColumns, s.cashLedgerEntries.createdAt)
  }
  if (key === "cash-day-closes") {
    return define(s.cashDayCloses, closesEnriched, s.cashDayCloses.createdAt)
  }
  if (key === "payments") {
    // Ledger-backed view: appointment payments (+ related till sources stay on cash-ledger).
    return {
      table: s.cashLedgerEntries as Table,
      columns: [
        c("شناسه", s.cashLedgerEntries.id),
        c("شناسه نوبت", s.cashLedgerEntries.appointmentId),
        c("بیمار", ledgerPatient),
        c("نوع", s.cashLedgerEntries.kind),
        c("روش", s.cashLedgerEntries.method),
        n("مبلغ (ریال)", s.cashLedgerEntries.amount),
        c("سررسید (میلادی)", s.cashLedgerEntries.dueDate),
        c("روز صندوق", s.cashLedgerEntries.businessDay, "date"),
        c("ثبت دیرهنگام", s.cashLedgerEntries.lateEntry),
        c("دلیل دیرهنگام", s.cashLedgerEntries.lateReason),
        c("ثبت پس از بستن", lateAfterClose),
        d("ثبت", s.cashLedgerEntries.createdAt),
      ],
      date: s.cashLedgerEntries.createdAt,
    }
  }
  if (key === "package-payments") {
    return {
      table: s.cashLedgerEntries as Table,
      columns: [
        c("شناسه", s.cashLedgerEntries.id),
        c("شناسه دوره فروخته‌شده", s.cashLedgerEntries.patientPackageId),
        c("بیمار", ledgerPatient),
        n("مبلغ (ریال)", s.cashLedgerEntries.amount),
        c("نوع", s.cashLedgerEntries.kind),
        c("روش", s.cashLedgerEntries.method),
        c("روز صندوق", s.cashLedgerEntries.businessDay, "date"),
        c("ثبت دیرهنگام", s.cashLedgerEntries.lateEntry),
        c("دلیل دیرهنگام", s.cashLedgerEntries.lateReason),
        c("ثبت پس از بستن", lateAfterClose),
        d("ثبت", s.cashLedgerEntries.createdAt),
      ],
      date: s.cashLedgerEntries.createdAt,
    }
  }
  return EXPORT_DATA[key]
}

function usesBusinessDay(key: ExportKey, mode: ExportMode): boolean {
  if (!mode.excelLedger) return false
  return key === "cash-ledger" || key === "payments" || key === "package-payments"
}

function ledgerSourceFilter(key: ExportKey, mode: ExportMode): SQL | undefined {
  if (!mode.excelLedger) return undefined
  if (key === "payments") return eq(s.cashLedgerEntries.source, "payments")
  if (key === "package-payments") return eq(s.cashLedgerEntries.source, "package_payments")
  if (key === "cash-ledger") return undefined
  return undefined
}

const dateFormat = new Intl.DateTimeFormat("fa-IR-u-nu-latn", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
/** Align with PAYMENT_METHOD_LABEL + other enums (fix B: pos not card). */
const labels: Record<string, string> = {
  open: "باز", snoozed: "موکول‌شده", booked: "نوبت ثبت‌شده", dismissed: "منصرف",
  urgent: "فوری", high: "زیاد", normal: "عادی", low: "کم",
  touch_up: "ترمیم", repeat: "تکرار خدمت", rebook: "نوبت مجدد",
  confirmed: "تأییدشده", done: "انجام‌شده", no_show: "غیبت", canceled: "لغوشده", arrived: "رسیده", in_visit: "در حال ویزیت",
  new: "جدید", contacted: "تماس‌گرفته‌شده", qualified: "واجد شرایط", won: "تبدیل‌شده", lost: "از دست رفته",
  draft: "پیش‌نویس", closed: "بسته", intake: "ورود", adjust: "تعدیل", correction: "اصلاح",
  payment: "پرداخت", refund: "استرداد", discount: "تخفیف",
  pos: "کارت‌خوان", cash: "نقدی", transfer: "کارت‌به‌کارت", credit: "نسیه", cheque: "چک",
  card: "کارت", // legacy alias only
  payments: "پرداخت نوبت", package_payments: "قسط دوره", prepaid: "پیش‌پرداخت", service_record: "پرداخت خدمت", manual: "دستی",
  per_unit: "به ازای واحد", per_area: "به ازای ناحیه", per_session: "جلسه‌ای", fixed: "ثابت",
  fixed_rent: "اجاره ثابت", service_pct: "درصد خدمت", referral_pct: "درصد معرفی", profit_split_after_cost: "تقسیم سود پس از هزینه", rent_plus_referral_pct: "اجاره و درصد معرفی",
  sms: "پیامک", instagram: "اینستاگرام", referral: "معرفی", walk_in: "مراجعه حضوری", phone: "تلفن", other: "سایر", male: "مرد", female: "زن", unknown: "نامشخص",
  complete: "کامل", partial: "نیمه‌باز",
  true: "بله", false: "خیر",
}

export function exportCell(value: unknown, kind: Column["kind"]): ExcelCell {
  if (value == null) return null
  if (kind === "date") {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return new Intl.DateTimeFormat("fa-IR-u-nu-latn", {
        timeZone: "Asia/Tehran",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(`${value}T12:00:00+03:30`))
    }
    return dateFormat.format(new Date(value as string | Date))
  }
  if (kind === "label") {
    if (typeof value === "boolean") return value ? "بله" : "خیر"
    return labels[String(value)] ?? String(value)
  }
  if (kind === "number") {
    const raw = String(value)
    // Excel stores only 15 significant digits. Keep larger exact DB numerics as text.
    if (/^-?\d+(\.\d+)?$/.test(raw) && raw.replace(/[^0-9]/g, "").replace(/^0+/, "").length <= 15) return Number(raw)
    return raw
  }
  return typeof value === "boolean" ? value : String(value)
}

type ExportFilters = { chunk?: boolean; after?: string | null; line?: string | null }

function rangePredicate(key: ExportKey, dateCol: AnyPgColumn, from?: Date, until?: Date, mode: ExportMode = {}): SQL | undefined {
  if (SNAPSHOT_EXPORT_KEYS.has(key)) return undefined
  if (key === "settlements") {
    if (!from && !until) return undefined
    const start = from ?? new Date(0)
    const endInclusive = until ? new Date(until.getTime() - 1) : new Date()
    const periods = periodsBetween(start, endInclusive)
    return periods.length ? inArray(s.settlements.period, periods) : sql`false`
  }
  if (key === "cash-day-closes") {
    if (!from && !until) return undefined
    return and(
      from ? sql`${s.cashDayCloses.day} >= ${tehranIsoDate(from)}::date` : undefined,
      until ? sql`${s.cashDayCloses.day} < ${tehranIsoDate(until)}::date` : undefined,
    )
  }
  if (usesBusinessDay(key, mode)) {
    if (!from && !until) return undefined
    return and(
      from ? sql`${s.cashLedgerEntries.businessDay} >= ${tehranIsoDate(from)}::date` : undefined,
      until ? sql`${s.cashLedgerEntries.businessDay} < ${tehranIsoDate(until)}::date` : undefined,
    )
  }
  return and(from ? gte(dateCol, from) : undefined, until ? lt(dateCol, until) : undefined)
}

export function exportQuery(key: ExportKey, tid: string, from?: Date, until?: Date, filters: ExportFilters = {}, mode: ExportMode = {}): SQL {
  const spec = resolveSpec(key, mode)
  const lineColumn = key === "patients" ? s.patients.originLineId : key === "services" ? s.serviceCatalog.lineId : key === "service-records" ? s.serviceRecords.lineId : null
  const columns = spec.columns.map((column, index) => sql`${column.value} as ${sql.identifier(`c${index}`)}`)
  const order =
    filters.chunk ? sql`${spec.table.id}`
    : key === "settlements" ? sql`${s.settlements.period}, ${spec.table.id}`
    : key === "cash-day-closes" ? sql`${s.cashDayCloses.day}, ${spec.table.id}`
    : usesBusinessDay(key, mode) ? sql`${s.cashLedgerEntries.businessDay}, ${spec.table.id}`
    : sql`${spec.date}, ${spec.table.id}`
  const voidFilter =
    mode.excelLedger && (key === "cash-ledger" || key === "payments" || key === "package-payments")
      ? isNull(s.cashLedgerEntries.voidedAt)
      : undefined
  return sql`select ${sql.join(columns, sql`, `)} from ${spec.table}
    where ${and(
      eq(spec.table.tenantId, tid),
      rangePredicate(key, spec.date, from, until, mode),
      voidFilter,
      ledgerSourceFilter(key, mode),
      filters.after ? gt(spec.table.id, filters.after) : undefined,
      filters.line && lineColumn ? eq(lineColumn, filters.line) : undefined,
    )}
    order by ${order} limit ${EXPORT_MAX_ROWS + 1}`
}

export async function readExport(tx: Tx, key: ExportKey, tid: string, from?: Date, until?: Date, filters: ExportFilters = {}, mode: ExportMode = {}) {
  const spec = resolveSpec(key, mode)
  await tx.execute(sql`set local statement_timeout = '15s'`)
  const result = await tx.execute(exportQuery(key, tid, from, until, filters, mode))
  const hasMore = result.rows.length > EXPORT_MAX_ROWS
  if (hasMore && !filters.chunk) throw new HttpError(413, "بیش از ۱۰٬۰۰۰ ردیف است؛ بازه تاریخ را کوچک‌تر کنید. هیچ فایل ناقصی ساخته نشد.")
  const rows = result.rows.slice(0, EXPORT_MAX_ROWS)
  return {
    headers: spec.columns.map((column) => column.title),
    rows: rows.map((row) => spec.columns.map((column, index) => exportCell(row[`c${index}`], column.kind))),
    next: hasMore ? String(rows.at(-1)!.c0) : null,
  }
}
