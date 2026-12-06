// جملهٔ فارسیِ هر رخداد دفتر حسابرسی.
//
// چرا جدا از صفحه: ستون توضیحات تا امروز `Object.entries(diff)` را با `·` به هم
// می‌چسباند و خروجی‌اش چیزی مثل «سفارش: {} · لاین: 1117 · شناسه: afdc0-…» بود —
// برچسب فارسی ولی **مقدار خام**. مالک (۲۰۲۶-۰۸-۱۷): «اصلاً نمی‌فهمم؛ جوری بنویس
// که هر کسی بفهمد.» منطق اینجاست تا تست‌پذیر باشد، نه داخل کامپوننت.
import { formatRial } from "@/components/money"
import { formatJalali, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"

export type AuditDiff = Record<string, unknown> | null

/** همان رشته‌های `entity` که `logAudit` در کل ریپو می‌نویسد */
export const ENTITY_LABEL: Record<string, string> = {
  api_token: "توکن API",
  audit_log: "دفتر حسابرسی",
  baryon_console: "کنسول Baryon",
  appointment: "نوبت",
  article: "مقاله",
  campaign: "کمپین",
  consumable_item: "کالای انبار",
  contract: "قرارداد",
  lead: "سرنخ",
  lead_event: "رویداد سرنخ",
  package: "دوره",
  package_payment: "پرداخت دوره",
  patient: "بیمار",
  patient_package: "دورهٔ بیمار",
  patient_photo: "عکس بیمار",
  payment: "پرداخت",
  provider: "ارائه‌دهنده",
  recall: "پیگیری",
  // اتاق‌ها در `v1.6` برچیده شدند ولی رخدادهای قدیمی در دفتر مانده‌اند
  room: "اتاق",
  service_catalog: "خدمت",
  service_line: "لاین",
  service_record: "رکورد خدمت",
  service_recipe: "دستور مصرف",
  settlement: "تسویه",
  shift_schedule: "برنامهٔ شیفت",
  sms_outbox: "پیامک",
  tenant_settings: "تنظیمات کلینیک",
  user: "کاربر",
}

/**
 * فعل هر کنش. سه تای آخر در پایگاه داده هستند ولی در نقشهٔ صفحه نبودند، پس
 * رشتهٔ لاتین خام روی صفحه می‌نشست.
 */
export const ACTION_LABEL: Record<string, string> = {
  create: "ایجاد",
  update: "ویرایش",
  delete: "حذف",
  deactivate: "غیرفعال‌سازی",
  activate: "فعال‌سازی",
  archive_delete: "حذف کامل با سوابق",
  bulk_recode: "تغییر گروهی کد پرونده",
  login: "ورود",
  bulk_read: "برداشت انبوه",
  confirm: "تأیید",
  convert: "تبدیل",
  replace: "جایگزینی",
  api_token_denied: "ردِ توکن",
  reset_password: "بازنشانی رمز",
  over_price: "مبلغ بالاتر از کاتالوگ",
}

/** مبلغ — همیشه ریال کامل، بدون خلاصه‌سازی */
const MONEY = new Set([
  "amount", "price", "defaultPrice", "unitCost", "discount", "paidAmount", "paidAfter",
  "gross", "cost", "prepaidAmount", "clinicShare", "providerShare", "consumableCost",
  "unitPurchasePrice", "movedPaid",
  "catalogAmount", "enteredAmount", "difference", "overPriceCatalogAmount",
])

/** تاریخ و ساعت — ذخیره `UTC`، نمایش شمسی به وقت تهران */
const MOMENT = new Set([
  "startsAt", "endsAt", "performedAt", "takenAt", "dueAt", "effectiveFrom", "effectiveTo",
  "nextFollowUpAt", "nextContactAt", "publishAt", "convertedAt", "confirmedAt", "createdAt", "updatedAt",
])

/** واژه‌نامهٔ مقدارهای شمارشی — بدون این، `booked` و `cash` لاتین می‌مانند */
const VALUE_LABEL: Record<string, string> = {
  booked: "رزرو", confirmed: "تأییدشده", arrived: "رسیده", in_visit: "در ویزیت",
  done: "انجام‌شده", no_show: "غیبت", canceled: "لغوشده",
  cash: "نقدی", card: "کارت‌خوان", transfer: "کارت به کارت", credit: "اعتباری",
  walk_in: "مراجعهٔ حضوری", instagram: "اینستاگرام", referral: "معرفی", campaign: "کمپین",
  management: "مدیریت", secretary: "منشی", line: "لاین", sales: "فروش",
  fixed: "قیمت ثابت", per_session: "به‌ازای جلسه", per_unit: "به‌ازای واحد",
  profit_split_after_cost: "سهم از سود بعد از کسر هزینه",
  revenue_share: "سهم از درآمد", fixed_fee: "دستمزد ثابت",
  before: "قبل", after: "بعد", call: "تماس", note: "یادداشت", rebook: "نوبت دوباره",
  open: "باز", snoozed: "موکول", dismissed: "منصرف",
  sms: "پیامک", whatsapp: "واتساپ", result: "نتیجه",
  answered: "پاسخ داد", no_answer: "پاسخ نداد", switched_off: "خاموش بود",
  wrong_number: "شماره اشتباه", callback: "تماس مجدد",
  normal: "عادی", high: "مهم", urgent: "فوری",
  magazine: "مجله", baryon: "دستیار مدیر", reports_ro: "گزارش‌های فقط‌خواندنی",
}

/** برچسب فیلد — فقط برای سطرهای تغییر، نه برای جملهٔ اصلی */
const FIELD_LABEL: Record<string, string> = {
  amount: "مبلغ", price: "قیمت", defaultPrice: "قیمت پایه", discount: "تخفیف",
  catalogAmount: "قیمت کاتالوگ", enteredAmount: "مبلغ واردشده", difference: "اختلاف",
  overPriceCatalogAmount: "قیمت کاتالوگ", overPriceExplanation: "توضیح مبلغ بالاتر",
  paidAmount: "مبلغ پرداختی", status: "وضعیت", state: "وضعیت پیگیری",
  outcome: "نتیجه تماس", name: "نام", phone: "شماره",
  code: "کد پرونده", stock: "موجودی", stockDelta: "ورود موجودی", minStock: "حداقل موجودی",
  unit: "واحد مصرف", purchaseUnit: "واحد خرید", packRatio: "نسبت بسته", unitCost: "هزینهٔ واحد",
  category: "دسته", location: "محل", note: "یادداشت", reason: "علت", kind: "نوع",
  method: "روش پرداخت", source: "طریقهٔ آشنایی", role: "نقش", scope: "دسترسی",
  active: "فعال بودن", ownsClients: "مالکیت مشتری", remindSms: "یادآوری پیامکی",
  smsReceipt: "رسید پیامکی", durationMin: "مدت", sessions: "تعداد جلسه",
  rate: "درصد سهم", ruleType: "نوع قرارداد", pricingModel: "مدل قیمت",
  startsAt: "زمان شروع", endsAt: "زمان پایان", performedAt: "زمان انجام",
  effectiveFrom: "از تاریخ", effectiveTo: "تا تاریخ", dueAt: "سررسید",
  nextFollowUpAt: "پیگیری بعدی", nextContactAt: "تماس بعدی", takenAt: "تاریخ عکس", period: "دوره",
  priority: "اولویت",
  total: "تعداد کل", pageSize: "اندازهٔ صفحه", page: "صفحه", byteSize: "حجم فایل",
  custom: "فیلدهای سفارشی", zone: "ناحیه", floor: "طبقه", channel: "کانال",
}

const REDACTED = "[حذف‌شده]"
const isId = (key: string) => key === "id" || /Id$/.test(key)

/** یک مقدار خام را به چیزی که آدم می‌خواند تبدیل می‌کند */
export function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "خالی"
  if (typeof value === "boolean") return value ? "بله" : "خیر"
  if (value === REDACTED) return "ثبت‌نشده در دفتر"
  if (MONEY.has(key) && typeof value === "number") return formatRial(value)
  if (MOMENT.has(key) && typeof value === "string") {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) return `${formatJalali(d)} ساعت ${formatTehranTime(d)}`
  }
  if (typeof value === "string" && VALUE_LABEL[value]) return VALUE_LABEL[value]
  // `scope_disabled:reports_ro` و مانندش — بخش دوم همان چیزی است که آدم می‌شناسد
  if (typeof value === "string" && value.includes(":")) {
    const tail = value.slice(value.indexOf(":") + 1)
    if (VALUE_LABEL[tail]) return VALUE_LABEL[tail]
  }
  if (typeof value === "number") return toPersianDigits(String(value))
  if (typeof value === "string") return value
  return "مقدار پیچیده"
}

/**
 * سطرهای «چه چیزی عوض شد» به زبان آدمیزاد. شناسه‌ها و مقدارهای پیچیده اینجا
 * نمی‌آیند؛ جایشان «جزئیات فنی» تاشوی صفحه است.
 */
export function changeLines(diff: AuditDiff): string[] {
  if (!diff) return []
  const out: string[] = []
  for (const [key, value] of Object.entries(diff)) {
    if (isId(key)) continue
    if (value === null && !Array.isArray(value)) continue
    if (typeof value === "object" && !Array.isArray(value)) continue
    const label = FIELD_LABEL[key]
    if (!label) continue
    if (Array.isArray(value) && value.length === 2) {
      const [before, after] = value
      out.push(
        before === null || before === undefined
          ? `${label} روی ${formatValue(key, after)} تنظیم شد.`
          : `${label} از ${formatValue(key, before)} به ${formatValue(key, after)} تغییر کرد.`,
      )
    } else if (!Array.isArray(value)) {
      out.push(`${label}: ${formatValue(key, value)}`)
    }
  }
  return out
}

/** پیامد — همان چیزی که مالک واقعاً دنبالش می‌گردد، نه خودِ تغییر */
export function consequenceOf(action: string, entity: string, diff: AuditDiff): string | null {
  const amount = diff && typeof diff.amount === "number" ? diff.amount : null
  if (action === "delete" && entity === "service_record" && amount !== null)
    return `مبلغ ${formatRial(amount)} از گزارش درآمد کم شد.`
  if (action === "delete" && entity === "payment" && amount !== null)
    return `حساب بیمار ${formatRial(amount)} تغییر کرد.`
  if (action === "create" && (entity === "payment" || entity === "package_payment") && amount !== null)
    return `حساب بیمار ${formatRial(amount)} کم شد.`
  if (action === "create" && entity === "settlement") return "این دوره دیگر قابل ویرایش نیست."
  if (action === "create" && entity === "api_token")
    return "این توکن تا وقتی باطل نشود به داده دسترسی دارد."
  if (action === "api_token_denied") return "کسی با کلید نامعتبر تلاش کرد وارد شود."
  if (action === "reset_password") return "کاربر با رمز تازه می‌تواند وارد شود."
  if (action === "deactivate" && entity === "user")
    return "این کاربر دیگر نمی‌تواند وارد شود. حسابش پاک نشده."
  if (action === "bulk_read" && diff && typeof diff.total === "number")
    return `${toPersianDigits(String(diff.total))} ردیف یک‌جا از سامانه بیرون رفت.`
  if (action === "delete" && entity === "contract")
    return "تا وقتی قرارداد تازه ثبت نشود، کارکرد این ارائه‌دهنده سهم صفر می‌گیرد."
  return null
}

/** نامِ نمایشیِ خودِ ردیف، اگر `diff` اسمی داشته باشد که آدمِ واقعی نباشد */
function subjectOf(entity: string, diff: AuditDiff): string {
  if (!diff) return ""
  const person = ["patient", "lead", "user", "provider"].includes(entity)
  const name = diff.name
  if (!person && typeof name === "string" && name !== REDACTED) return ` «${name}»`
  const code = diff.code
  if (typeof code === "string" && code !== REDACTED) return ` ${code}`
  return ""
}

/** جملهٔ اصلی: فاعل ندارد (نامِ کاربر بالای کارت است)، فعل و مفعول دارد */
export function sentenceOf(action: string, entity: string, diff: AuditDiff): string {
  const label = ENTITY_LABEL[entity] ?? entity
  const subject = subjectOf(entity, diff)
  switch (action) {
    case "login":
      return "وارد سامانه شد."
    case "create":
      return `یک ${label} تازه ساخت${subject ? `:${subject}` : ""}.`
    case "update":
      return `${label}${subject} را عوض کرد.`
    case "delete":
      return `${label}${subject} را پاک کرد.`
    case "archive_delete":
      return `${label}${subject} را با تمام سوابقش پاک کرد.`
    case "deactivate":
      return `${label}${subject} را غیرفعال کرد.`
    case "activate":
      return `${label}${subject} را دوباره فعال کرد.`
    case "confirm":
      return `${label}${subject} را تأیید کرد.`
    case "convert":
      return "یک سرنخ را به پروندهٔ بیمار تبدیل کرد."
    case "replace":
      return `${label}${subject} را با نسخهٔ تازه جایگزین کرد.`
    case "reset_password":
      return `رمز عبور کاربر${subject} را از نو ساخت.`
    case "bulk_recode":
      return "کد پروندهٔ یک بیمار را عوض کرد."
    case "bulk_read":
      return `فهرست کامل ${label} را یک‌جا برداشت.`
    case "api_token_denied":
      return "یک درخواست بیرونی با توکن نامعتبر رد شد."
    case "over_price":
      return `مبلغ ${label}${subject} را بالاتر از قیمت کاتالوگ ثبت کرد.`
    default:
      return `${ACTION_LABEL[action] ?? action} روی ${label}${subject}.`
  }
}

export type AuditStory = { sentence: string; changes: string[]; consequence: string | null }

export function describeAudit(row: {
  action: string
  entity: string
  diff: AuditDiff
}): AuditStory {
  return {
    sentence: sentenceOf(row.action, row.entity, row.diff),
    changes: changeLines(row.diff),
    consequence: consequenceOf(row.action, row.entity, row.diff),
  }
}
