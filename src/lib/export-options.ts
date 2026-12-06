/** Client-safe catalogue; database expressions live only in export-data.ts. */

export const EXPORT_GROUPS = [
  { id: "people", title: "بیمار و پذیرش" },
  { id: "schedule", title: "نوبت و جریان" },
  { id: "money", title: "صندوق و مالی" },
  { id: "catalog", title: "خدمات و منابع" },
  { id: "followup", title: "پیگیری و بازاریابی" },
  { id: "staff", title: "پرسنل" },
] as const

export type ExportGroupId = (typeof EXPORT_GROUPS)[number]["id"]

export const EXPORT_OPTIONS = [
  { key: "patients", title: "بیماران", path: "/patients", date: "تاریخ تشکیل پرونده", group: "people" },
  { key: "leads", title: "سرنخ‌ها و تماس‌های پذیرش", path: "/leads", date: "تاریخ ایجاد سرنخ", group: "people" },
  { key: "appointments", title: "نوبت‌ها", path: "/appointments", date: "زمان نوبت", group: "schedule" },
  { key: "service-records", title: "خدمات انجام‌شده", path: "/flow", date: "زمان انجام خدمت", group: "schedule" },
  { key: "recalls", title: "پیگیری بیماران", path: "/recalls", date: "سررسید پیگیری", group: "followup" },
  { key: "payments", title: "دریافت‌ها و اصلاحات صندوق نوبت‌ها", path: "/cash", date: "تاریخ ثبت پرداخت", group: "money" },
  { key: "package-payments", title: "دریافت‌های دوره‌ها", path: "/cash", date: "تاریخ ثبت پرداخت", group: "money" },
  { key: "cash-ledger", title: "دفتر مشترک صندوق", path: "/cash", date: "روز صندوق تهران", group: "money" },
  { key: "cash-day-closes", title: "بستن‌های صندوق روز", path: "/cash", date: "روز تقویم تهران", group: "money" },
  { key: "settlements", title: "تسویه‌های ثبت‌شده", path: "/settlements", date: "دوره مالی شمسی هم‌پوشان با بازه", group: "money" },
  { key: "contracts", title: "قراردادها", path: "/contracts", date: "تاریخ شروع قرارداد", group: "money" },
  { key: "services", title: "فهرست خدمات", path: "/services", date: "تاریخ ایجاد خدمت", group: "catalog" },
  { key: "packages", title: "فهرست دوره‌ها", path: "/packages", date: "تاریخ ایجاد دوره", group: "catalog" },
  { key: "patient-packages", title: "دوره‌های فروخته‌شده", path: "/packages", date: "تاریخ فروش", group: "catalog" },
  { key: "inventory", title: "موجودی انبار", path: "/consumables", date: "فوری — موجودی فعلی (بازه تاریخ اعمال نمی‌شود)", group: "catalog" },
  { key: "stock-movements", title: "گردش انبار", path: "/consumables", date: "تاریخ ثبت گردش", group: "catalog" },
  { key: "campaigns", title: "کمپین‌ها", path: "/campaigns", date: "تاریخ شروع کمپین", group: "followup" },
  { key: "contacts", title: "بانک مخاطبان", path: "/campaigns", date: "تاریخ ورود مخاطب", group: "followup" },
  { key: "providers", title: "ارائه‌دهندگان", path: "/settings", date: "فوری — فهرست فعلی (بازه تاریخ اعمال نمی‌شود)", group: "staff" },
  { key: "lines", title: "لاین‌ها", path: "/settings", date: "فوری — فهرست فعلی (بازه تاریخ اعمال نمی‌شود)", group: "staff" },
] as const

export type ExportKey = (typeof EXPORT_OPTIONS)[number]["key"]
export const EXPORT_MAX_ROWS = 10_000

/** Snapshot catalogues: from/to do not filter rows (current state). */
export const SNAPSHOT_EXPORT_KEYS = new Set<ExportKey>(["inventory", "providers", "lines"])

/**
 * Sections that require tenants.config.cashExcelLedger (or CASH_EXCEL_LEDGER).
 * Default OFF: omit from the management UI catalogue; HTTP still 400s if requested.
 */
export const EXCEL_LEDGER_EXPORT_KEYS = new Set<ExportKey>(["cash-ledger"])

export function exportKey(value: string | null): ExportKey | null {
  return EXPORT_OPTIONS.find((option) => option.key === value)?.key ?? null
}

export function defaultExportKey(pathname: string): ExportKey {
  return EXPORT_OPTIONS.find((option) => pathname === option.path)?.key ?? "patients"
}

/** UI catalogue. Pass `excelLedger: true` only when the tenant toggle is on. */
export function exportOptionsByGroup(mode: { excelLedger?: boolean } = {}) {
  const includeLedger = mode.excelLedger === true
  return EXPORT_GROUPS.map((group) => ({
    ...group,
    options: EXPORT_OPTIONS.filter(
      (option) =>
        option.group === group.id &&
        (includeLedger || !EXCEL_LEDGER_EXPORT_KEYS.has(option.key)),
    ).map((option) =>
      includeLedger && (option.key === "payments" || option.key === "package-payments")
        ? { ...option, date: "روز صندوق" }
        : option,
    ),
  })).filter((group) => group.options.length > 0)
}
