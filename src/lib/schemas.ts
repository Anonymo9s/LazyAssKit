import { toLatinDigits, toMobile } from "./digits"
import { z } from "zod"
import {
  appointmentStatus,
  campaignChannel,
  leadEventKind,
  leadSource,
  locationContext,
  patientFileStatus,
  paymentKind,
  paymentMethod,
  pricingModel,
  waitlistStatus,
} from "@/db/schema"
import { completePatientFieldIssues } from "@/lib/patient-file"
import { MAX_APPOINTMENT_MS } from "./appointment"
import { isDeferredMethod } from "./visit-types"

// اسکیمای بدنه درخواست‌ها اینجاست تا مسیرها نازک بمانند و بدون Next تست شوند.

// سقف طول — بدون آن هر فیلد متنی (و کپی‌اش در audit_logs.diff) بی‌کران بود
const nonEmpty = (error: string) => z.string().trim().min(1, { error }).max(2000, { error })
// سقف ریالی: هزار میلیارد — بدون آن حاصل‌ضرب qty × cost از int8 سرریز می‌کرد و دوره تسویه دائم 500 می‌داد
const rial = (label: string) =>
  z
    .int({ error: `${label} باید عدد صحیح باشد` })
    .min(0, { error: `${label} نمی‌تواند منفی باشد` })
    .max(1_000_000_000_000, { error: `${label} بیش از حد بزرگ است` })
/** ستون‌های int4 دیتابیس — بدون سقف، مقدار بزرگ 500 می‌داد */
const int4 = (label: string) => rial(label).max(2_147_483_647, { error: `${label} بیش از حد بزرگ است` })
const custom = z.record(z.string(), z.unknown()).optional()
const atLeastOneField = { error: "حداقل یک فیلد برای ویرایش لازم است" }
/**
 * تاریخِ بدون ساعت (`YYYY-MM-DD` میلادی) — ستون `date` پستگرس همین را می‌خواهد.
 * `refine` لازم است چون `2026-02-31` هم به الگو می‌خورد ولی تاریخ نیست.
 */
const isoDateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "تاریخ باید به شکل YYYY-MM-DD باشد" })
  .refine((v) => {
    const [y, m, d] = v.split("-").map(Number)
    const parsed = new Date(Date.UTC(y!, m! - 1, d!))
    return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m! - 1 && parsed.getUTCDate() === d
  }, { error: "تاریخ معتبر نیست" })

// حرف کد مشتری — حرف دومِ کد پرونده (`M` در `FM`). یک حرف لاتین تا دنبالهٔ
// عددیِ `maxCodeSuffix` مبهم نشود؛ یکتایی هر تنانت را `providers_tenant_code` می‌گیرد.
const providerCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]$/, { error: "حرف کد باید یک حرف لاتین باشد" })
  .transform((v) => v.toUpperCase())

/**
 * ساخت لاین تازه (۲۰۲۶-۰۸-۱۸). `code` یک حرف بزرگ لاتین است و پیشوند کد
 * پروندهٔ بیماران آن لاین می‌شود، پس بعد از ساخت قفل است — مثل `patients.code`
 * که فقط دستیِ مدیریت عوض می‌شود.
 */
export const lineCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]$/, { error: "کد لاین باید یک حرف بزرگ لاتین باشد، مثل `L`" }),
  name: nonEmpty("نام لاین الزامی است"),
  /** «مالک مشتری» — پروندهٔ بیمار می‌تواند به این لاین تعلق بگیرد */
  ownsClients: z.boolean().optional(),
  /** پیگیری خودکار برای خدمت‌های این لاین ساخته شود (پیش‌فرض بله) */
  recallsEnabled: z.boolean({ error: "تنظیم پیگیری نامعتبر است" }).optional(),
})

export const providerCreateSchema = z.object({
  name: nonEmpty("نام ارائه‌دهنده الزامی است"),
  lineId: z.uuid({ error: "لاین نامعتبر است" }).nullable().optional(),
  type: nonEmpty("نوع ارائه‌دهنده الزامی است"),
  code: providerCode.nullable().optional(),
})

export const providerPatchSchema = z
  .object({
    name: nonEmpty("نام ارائه‌دهنده الزامی است").optional(),
    lineId: z.uuid({ error: "لاین نامعتبر است" }).nullable().optional(),
    type: nonEmpty("نوع ارائه‌دهنده الزامی است").optional(),
    code: providerCode.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const patientCreateSchema = z
  .object({
    name: nonEmpty("نام بیمار الزامی است"),
    phone: nonEmpty("شماره تماس نمی‌تواند خالی باشد").optional(),
    // مالکیت اولیه = **لاین** (تصمیم مالک ۲۰۲۶-۰۸-۰۹). فقط لاین‌های دارای
    // `owns_clients` پذیرفته می‌شوند؛ نیامدنش یعنی مشتری خودِ کلینیک (کد `C`).
    originLineId: z.uuid({ error: "لاین مالک نامعتبر است" }).nullish(),
    // ارائه‌دهنده فقط حرف دومِ کد را می‌سازد (`FM` یعنی فیشالِ محمدی) — تقسیم پول
    // همچنان لاین‌محور است. باید عضو همان لاین باشد.
    originProviderId: z.uuid({ error: "ارائه‌دهندهٔ مالک نامعتبر است" }).nullish(),
    birthDate: isoDateOnly.nullish(),
    /**
     * پروندهٔ نیمه‌باز (LAZ-36): فقط نام+تلفن برای نوبت‌گیری. پیش‌فرض `complete`
     * است تا مسیرهای قدیمی (پذیرش کامل، تبدیل سرنخ) عوض نشوند.
     */
    fileStatus: z.enum(patientFileStatus.enumValues, { error: "وضعیت پرونده نامعتبر است" }).optional(),
    /**
     * «طریقه آشنایی» — همان فهرستِ منبعِ سرنخ، چون خروجی‌اش هم دقیقاً یک سرنخ
     * است: پروندهٔ تازه یک سرنخِ `won` می‌سازد و ترکیبِ منبعِ داشبورد دیگر فقط
     * سرنخ‌های دستی نیست.
     *
     * پیش‌فرض ندارد: `other` به‌عنوان پیش‌فرض یعنی همه روی «دیگر» می‌مانند و
     * ستون بی‌خاصیت می‌شود.
     */
    source: z.enum(leadSource.enumValues, { error: "طریقه آشنایی نامعتبر است" }).optional(),
    custom,
  })
  /**
   * کامل = همان `completePatientFieldIssues` (منبع مشترک با تکمیل پرونده).
   * نیمه‌باز فقط نام+موبایل معتبر می‌خواهد و از source معاف است (LAZ-36).
   */
  .superRefine((b, ctx) => {
    const partial = b.fileStatus === "partial"
    if (partial) {
      if (!b.phone?.trim()) {
        ctx.addIssue({ code: "custom", message: "برای پروندهٔ نیمه‌باز شماره تماس الزامی است", path: ["phone"] })
      } else if (!toMobile(b.phone)) {
        ctx.addIssue({ code: "custom", message: "شماره موبایل معتبر نیست", path: ["phone"] })
      }
      return
    }
    for (const issue of completePatientFieldIssues({
      name: b.name,
      phone: b.phone,
      originLineId: b.originLineId,
      source: b.source,
    })) {
      ctx.addIssue({ code: "custom", message: issue.message, path: [issue.path] })
    }
  })

export const patientPatchSchema = z
  .object({
    name: nonEmpty("نام بیمار الزامی است").optional(),
    phone: nonEmpty("شماره تماس نمی‌تواند خالی باشد").nullable().optional(),
    birthDate: isoDateOnly.nullable().optional(),
    /**
     * فقط `partial → complete` مجاز است (همان ردیف، بدون ادغام). برگشت به
     * نیمه‌باز عمداً نیست — وگرنه قفل خدمت دور زده می‌شد.
     */
    fileStatus: z.literal("complete").optional(),
    /**
     * هنگام تکمیل پروندهٔ نیمه‌باز برای مشتری کلینیک — همان `source` ساخت کامل.
     * روی خودِ `patients` ذخیره نمی‌شود؛ سرنخ `won` می‌سازد.
     */
    source: z.enum(leadSource.enumValues, { error: "طریقه آشنایی نامعتبر است" }).optional(),
    /**
     * اصلاح دستی کد پرونده (تصمیم مالک ۲۰۲۶-۰۸-۱۷). فقط مدیریت — گاردِ نقش در
     * مسیر است. الگو همان چیزی است که `nextPatientCode` می‌سازد: حرف‌های
     * بزرگِ لاین و شخص، بعد شماره. یکتایی را قیدِ `patients_tenant_code`
     * می‌گیرد، نه اینجا.
     */
    code: z
      .string()
      .trim()
      .regex(/^[A-Z]{1,3}\d{1,6}$/, { error: "کد باید مثل `FT2996` باشد: حرف بزرگ و بعد شماره" })
      .optional(),
    /**
     * انتقال پرونده به لاین دیگر (تصمیم مالک ۲۰۲۶-۰۸-۱۷). فقط مدیریت —
     * گاردِ نقش در خودِ مسیر است، نه اینجا، چون `schema` نقش را نمی‌بیند.
     * `null` یعنی «بی‌مالک» که همان استخر مشترک است.
     */
    originLineId: z.uuid({ error: "لاین مالک نامعتبر است" }).nullable().optional(),
    custom,
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

/**
 * ویرایش لاین. `code` بیرون است: حرفِ لاین در کدِ **پرونده‌های صادرشده** نشسته
 * (`FM3046`) و عوض‌کردنش کدهای قدیمی را از لاین‌شان جدا می‌کرد — مثل `lineId`
 * خدمت، بعد از ساخت قفل است. ساختِ لاین هم فعلاً کارِ `seed` است.
 */
export const serviceLinePatchSchema = z
  .object({
    name: nonEmpty("نام لاین الزامی است").optional(),
    ownsClients: z.boolean({ error: "مالکیت مشتری نامعتبر است" }).optional(),
    /** بایگانی: لاین از فهرست‌های انتخاب می‌رود، ردیف و نامش می‌ماند */
    active: z.boolean({ error: "وضعیت لاین نامعتبر است" }).optional(),
    recallsEnabled: z.boolean({ error: "تنظیم پیگیری نامعتبر است" }).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const serviceCreateSchema = z.object({
  lineId: z.uuid({ error: "لاین نامعتبر است" }),
  name: nonEmpty("نام خدمت الزامی است"),
  category: nonEmpty("دسته نمی‌تواند خالی باشد").nullable().optional(),
  /** درخت دسته (v2.06)؛ با نام برگ در `category` همگام می‌شود */
  categoryId: z.uuid({ error: "دسته نامعتبر است" }).nullable().optional(),
  pricingModel: z.enum(pricingModel.enumValues, { error: "مدل قیمت‌گذاری نامعتبر است" }),
  defaultPrice: rial("قیمت پایه"),
  durationMin: int4("مدت زمان").nullable().optional(),
  // دو سررسید جدا؛ خالی یعنی این خدمت آن نوبت را ندارد. صفر رد می‌شود چون
  // سررسیدِ همان‌لحظه یعنی پیگیری از بدو تولد سررسیدشده
  touchUpDays: int4("فاصله ترمیم").min(1, { error: "فاصله ترمیم باید حداقل یک روز باشد" }).nullable().optional(),
  repeatDays: int4("فاصله تزریق دوم").min(1, { error: "فاصله تزریق دوم باید حداقل یک روز باشد" }).nullable().optional(),
})

export const servicePatchSchema = z
  .object({
    name: nonEmpty("نام خدمت الزامی است").optional(),
    category: nonEmpty("دسته نمی‌تواند خالی باشد").nullable().optional(),
    categoryId: z.uuid({ error: "دسته نامعتبر است" }).nullable().optional(),
    pricingModel: z.enum(pricingModel.enumValues, { error: "مدل قیمت‌گذاری نامعتبر است" }).optional(),
    defaultPrice: rial("قیمت پایه").optional(),
    durationMin: int4("مدت زمان").nullable().optional(),
    // دو سررسید جدا؛ خالی یعنی این خدمت آن نوبت را ندارد. صفر رد می‌شود چون
  // سررسیدِ همان‌لحظه یعنی پیگیری از بدو تولد سررسیدشده
  touchUpDays: int4("فاصله ترمیم").min(1, { error: "فاصله ترمیم باید حداقل یک روز باشد" }).nullable().optional(),
  repeatDays: int4("فاصله تزریق دوم").min(1, { error: "فاصله تزریق دوم باید حداقل یک روز باشد" }).nullable().optional(),
    /** بایگانی: خدمت از فهرست‌های انتخاب می‌رود، تاریخچه‌اش دست‌نخورده می‌ماند */
    active: z.boolean({ error: "وضعیت خدمت نامعتبر است" }).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const serviceCategoryCreateSchema = z.object({
  name: nonEmpty("نام دسته الزامی است").max(200, { error: "نام دسته بیش از حد بلند است" }),
  /** الزامی — دسته فقط روی یک لاین */
  lineId: z.uuid({ error: "لاین دسته نامعتبر است" }),
  /** منسوخ — تو در تو پذیرفته نمی‌شود */
  parentId: z.null({ error: "دسته‌ها تخت‌اند و والد نمی‌گیرند" }).optional(),
  sortOrder: int4("ترتیب").optional(),
})

export const serviceCategoryPatchSchema = z
  .object({
    name: nonEmpty("نام دسته الزامی است").max(200, { error: "نام دسته بیش از حد بلند است" }).optional(),
    lineId: z.uuid({ error: "لاین دسته نامعتبر است" }).optional(),
    /** فقط null برای تخت‌سازی — والد تازه رد می‌شود */
    parentId: z.null({ error: "دسته‌ها تخت‌اند و والد نمی‌گیرند" }).optional(),
    sortOrder: int4("ترتیب").optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const serviceRecordCreateSchema = z.object({
  patientId: z.uuid({ error: "بیمار نامعتبر است" }),
  serviceId: z.uuid({ error: "خدمت نامعتبر است" }),
  providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }),
  lineId: z.uuid({ error: "لاین نامعتبر است" }),
  // offset مجاز است تا کلاینت بتواند +03:30 بفرستد، نه فقط UTC
  performedAt: z.iso.datetime({ offset: true, error: "تاریخ انجام نامعتبر است" }),
  locationContext: z.enum(locationContext.enumValues, { error: "محل نامعتبر است" }).nullable().optional(),
  /** جلسه‌ای از یک دورهٔ پیش‌خریدشده — مبلغ را سرور از قیمت دوره حساب می‌کند */
  patientPackageId: z.uuid({ error: "دوره نامعتبر است" }).optional(),
  /** خدمتی که حین ویزیت زنده ثبت شد (طرح `4a`) — صندوق از همین جمع می‌زند */
  appointmentId: z.uuid({ error: "نوبت نامعتبر است" }).optional(),
  // با دوره اختیاری است (سرور تعیین می‌کند)، بدون دوره اجباری
  amount: rial("مبلغ").optional(),
  /** Legacy total — prefer discountShared + discountClinic (LAZ-67) */
  discount: rial("تخفیف").optional(),
  discountShared: rial("تخفیف مشترک").optional(),
  discountClinic: rial("تخفیف کلینیک").optional(),
  paidAmount: rial("مبلغ پرداختی").default(0),
  /** ص4: till method enum when paidAmount > 0 (free-text no longer accepted for new money) */
  paymentMethod: z.enum(paymentMethod.enumValues, { error: "روش پرداخت نامعتبر است" }).nullable().optional(),
  /**
   * LAZ-86: required (server-enforced) when amount > catalog price.
   * Optional in the schema so equal/lower amounts stay unchanged; empty string
   * is treated as missing.
   */
  overPriceExplanation: z
    .string({ error: "توضیحات نامعتبر است" })
    .trim()
    .max(2000, { error: "توضیحات بیش از حد بلند است" })
    .optional(),
  // مصرفی‌های همین خدمت — هزینه واحد از قیمت روز قلم snapshot می‌شود
  consumables: z
    .array(
      z.object({
        itemId: z.uuid({ error: "قلم مصرفی نامعتبر است" }),
        // ستون numeric(12,3) — دقت ریزتر بی‌صدا صفر می‌شد و هزینه واقعی از تسویه می‌افتاد
        qty: z
          .number({ error: "مقدار مصرف نامعتبر است" })
          .positive({ error: "مقدار مصرف باید مثبت باشد" })
          .multipleOf(0.001, { error: "دقت مقدار حداکثر سه رقم اعشار است" })
          .max(10_000, { error: "مقدار مصرف بیش از حد بزرگ است" }),
        stockLotId: z.uuid({ error: "لات نامعتبر است" }).optional(),
      }),
    )
    .max(50, { error: "حداکثر ۵۰ قلم مصرفی در هر رکورد" })
    .optional(),
  custom,
})
  // مبلغ فقط وقتی از کلاینت می‌آید که رکورد به دوره وصل نباشد — وگرنه دو منبع حقیقت
  .refine((b) => (b.patientPackageId ? b.amount === undefined : b.amount !== undefined), {
    path: ["amount"],
    error: "مبلغ جلسهٔ دوره را سرور تعیین می‌کند؛ برای خدمت عادی مبلغ الزامی است",
  })
  // پول دوره هنگام خرید گرفته شده — جلسه نه تخفیف دارد نه دریافتی تازه
  .refine(
    (b) =>
      !b.patientPackageId ||
      ((b.discount ?? 0) === 0 &&
        (b.discountShared ?? 0) === 0 &&
        (b.discountClinic ?? 0) === 0 &&
        b.paidAmount === 0),
    {
      path: ["patientPackageId"],
      error: "جلسهٔ دوره تخفیف یا پرداختی جدا نمی‌گیرد",
    },
  )
  .superRefine((b, ctx) => {
    const shared = b.discountShared ?? 0
    const clinic = b.discountClinic ?? 0
    const legacy = b.discount
    const total =
      b.discountShared !== undefined || b.discountClinic !== undefined
        ? shared + clinic
        : (legacy ?? 0)
    if (total > (b.amount ?? 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["discount"],
        message: "تخفیف نمی‌تواند از مبلغ بیشتر باشد",
      })
    }
    if (b.paidAmount > (b.amount ?? 0) - total) {
      ctx.addIssue({
        code: "custom",
        path: ["paidAmount"],
        message: "مبلغ پرداختی نمی‌تواند از مبلغ پس از تخفیف بیشتر باشد",
      })
    }
    // ص4: new non-package paidAmount must carry a till method (no methodless)
    if (!b.patientPackageId && b.paidAmount > 0 && !b.paymentMethod) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentMethod"],
        message: "روش پرداخت برای مبلغ پرداختی الزامی است",
      })
    }
  })

// نرخ: درصد (۰..۱۰۰، تا چهار اعشار — ستون numeric(16,4)) برای قواعد درصدی، مبلغ ریالی صحیح برای اجاره ثابت
export const contractCreateSchema = z
  .object({
    providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }),
    // `referral_pct` عمداً نیست: کمیسیون ارجاع برچیده شد (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
    // مقدارش در `enum` دیتابیس برای ردیف‌های تاریخی مانده ولی قرارداد تازه‌اش
    // ساخته نمی‌شود و موتور تسویه هم نادیده‌اش می‌گیرد.
    // LAZ-67 creatable: rent | sales_pct | profit_pct (legacy labels rejected on create)
    ruleType: z.enum(["rent", "sales_pct", "profit_pct"], {
      error: "نوع قرارداد نامعتبر است",
    }),
    rate: z
      .number({ error: "نرخ نامعتبر است" })
      .positive({ error: "نرخ باید مثبت باشد" })
      .multipleOf(0.0001, { error: "دقت نرخ حداکثر چهار رقم اعشار است" })
      .max(1_000_000_000_000, { error: "نرخ بیش از حد بزرگ است" }),
    serviceCategory: nonEmpty("دسته نمی‌تواند خالی باشد").nullable().optional(),
    categoryId: z.uuid({ error: "دسته نامعتبر است" }).nullable().optional(),
    /** Percent scope by service line (LAZ-84). Null/omit = all lines. */
    lineId: z.uuid({ error: "لاین نامعتبر است" }).nullable().optional(),
    locationContext: z.enum(locationContext.enumValues, { error: "محل نامعتبر است" }).nullable().optional(),
    effectiveFrom: z.iso.datetime({ offset: true, error: "تاریخ شروع نامعتبر است" }),
    effectiveTo: z.iso.datetime({ offset: true, error: "تاریخ پایان نامعتبر است" }).nullable().optional(),
  })
  .refine((b) => b.ruleType === "rent" || b.rate <= 100, {
    path: ["rate"],
    error: "نرخ درصدی نمی‌تواند از ۱۰۰ بیشتر باشد",
  })
  .refine((b) => b.ruleType !== "rent" || Number.isInteger(b.rate), {
    path: ["rate"],
    error: "اجاره ماهانه باید عدد صحیح ریالی باشد",
  })
  // دامنهٔ لاین/دسته/محل فقط برای درصد (دسته فقط نمایش — موتور از lineId می‌خواند)
  .refine(
    (b) =>
      b.ruleType === "sales_pct" ||
      b.ruleType === "profit_pct" ||
      (!b.serviceCategory && !b.categoryId && !b.lineId && !b.locationContext),
    { path: ["lineId"], error: "دامنهٔ لاین و محل فقط برای قراردادهای درصدی معنا دارد" },
  )
  // مقایسه instant نه رشته — offsetهای متفاوت رشته‌ای درست مقایسه نمی‌شوند
  .refine((b) => !b.effectiveTo || Date.parse(b.effectiveTo) > Date.parse(b.effectiveFrom), {
    path: ["effectiveTo"],
    error: "تاریخ پایان باید بعد از شروع باشد",
  })

// قرارداد effective-dated است — نوع/ارائه‌دهنده عوض نمی‌شود؛ برای تغییر، پایانش بده و جدید بساز
export const contractPatchSchema = z
  .object({
    rate: z
      .number({ error: "نرخ نامعتبر است" })
      .positive({ error: "نرخ باید مثبت باشد" })
      .multipleOf(0.0001, { error: "دقت نرخ حداکثر چهار رقم اعشار است" })
      .max(1_000_000_000_000, { error: "نرخ بیش از حد بزرگ است" })
      .optional(),
    serviceCategory: nonEmpty("دسته نمی‌تواند خالی باشد").nullable().optional(),
    categoryId: z.uuid({ error: "دسته نامعتبر است" }).nullable().optional(),
    lineId: z.uuid({ error: "لاین نامعتبر است" }).nullable().optional(),
    locationContext: z.enum(locationContext.enumValues, { error: "محل نامعتبر است" }).nullable().optional(),
    effectiveTo: z.iso.datetime({ offset: true, error: "تاریخ پایان نامعتبر است" }).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

/** مقدار ستون‌های `numeric(_,3)` — دقت ریزتر بی‌صدا صفر می‌شود */
const qty3 = (label: string, max: number) =>
  z
    .number({ error: `${label} نامعتبر است` })
    .min(0, { error: `${label} نمی‌تواند منفی باشد` })
    .multipleOf(0.001, { error: `دقت ${label} حداکثر سه رقم اعشار است` })
    .max(max, { error: `${label} بیش از حد بزرگ است` })

/** دستهٔ انبار طرح `5a` — «وسایل» موجودی ندارد و فقط تگ محل می‌گیرد */
export const CONSUMABLE_CATEGORIES = ["مواد", "مصرفی", "وسایل"] as const

const consumableFields = {
  name: nonEmpty("نام قلم مصرفی الزامی است"),
  unit: nonEmpty("واحد الزامی است"),
  unitCost: rial("هزینه واحد"),
  // نسبت بسته‌بندی (تصمیم مالک ۲۰۲۶-۰۸-۱۰): «۱ جعبه = ۲ ویال». خالی یعنی
  // خرید و مصرف یک واحدند
  purchaseUnit: nonEmpty("واحد خرید نمی‌تواند خالی باشد").nullable().optional(),
  packRatio: qty3("نسبت بسته", 100_000).nullable().optional(),
  /** موجودی همیشه به **واحد مصرف** است */
  stock: qty3("موجودی", 10_000_000).optional(),
  /** آستانهٔ کسری، به همان واحد مصرف. خالی یعنی آستانه‌ای تعریف نشده */
  minStock: qty3("حداقل موجودی", 10_000_000).nullable().optional(),
  category: z.enum(CONSUMABLE_CATEGORIES, { error: "دستهٔ انبار نامعتبر است" }).nullable().optional(),
  location: nonEmpty("تگ محل نمی‌تواند خالی باشد").nullable().optional(),
}

/** واحد خرید بدون نسبت (و برعکس) نصفه است و موجودی را غلط نشان می‌دهد */
const packPair = (b: { purchaseUnit?: string | null; packRatio?: number | null }) =>
  (b.purchaseUnit ?? null) === null
    ? (b.packRatio ?? null) === null
    : typeof b.packRatio === "number" && b.packRatio > 0
const packPairError = {
  path: ["packRatio"],
  error: "واحد خرید و نسبت بسته باید با هم بیایند و نسبت بزرگ‌تر از صفر باشد",
}

export const consumableItemCreateSchema = z.object(consumableFields).refine(packPair, packPairError)

export const consumableItemPatchSchema = z
  .object({
    ...consumableFields,
    name: consumableFields.name.optional(),
    unit: consumableFields.unit.optional(),
    unitCost: consumableFields.unitCost.optional(),
    /**
     * «ثبت ورود کالا» (طرح `5a`): افزودن به موجودی، نه نشاندن مقدار مطلق.
     * سرور `stock = stock + delta` را داخل همان `UPDATE` حساب می‌کند، پس دو
     * انباردار همزمان ورودِ هم را پاک نمی‌کنند — با `stock` مطلق این اتفاق می‌افتاد.
     * مقدار به **واحد مصرف** است، مثل خودِ `stock`.
     */
    // `positive` لازم است: `qty3` صفر را می‌پذیرد و ورودِ صفر یعنی یک `UPDATE`
    // بی‌اثر بعلاوهٔ پیام موفقیت دروغین
    stockDelta: qty3("مقدار ورود", 10_000_000).positive({ error: "مقدار ورود باید بزرگ‌تر از صفر باشد" }).optional(),
    /** تأمین‌کننده و قیمت خرید هر واحد (v1.33) — به دفتر `stock_movements` می‌روند، نه روی خودِ قلم */
    supplier: nonEmpty("نام تأمین‌کننده نمی‌تواند خالی باشد").optional(),
    unitPurchasePrice: rial("قیمت خرید واحد").optional(),
    lotCode: nonEmpty("کد بچ نمی‌تواند خالی باشد").optional(),
    expiresAt: z.iso.datetime({ offset: true, error: "تاریخ انقضا نامعتبر است" }).optional(),
    /** بایگانی نرم (v1.69): قلمی که مصرف ثبت‌شده دارد و حذف نمی‌شود */
    archived: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
  // هر دو با هم یعنی دو منبع حقیقت برای یک ستون
  .refine((b) => b.stock === undefined || b.stockDelta === undefined, {
    path: ["stockDelta"],
    error: "موجودی و مقدار ورود با هم فرستاده نمی‌شوند",
  })
  // بایگانی فقط تغییر وضعیت است، نه ورود/خروج موجودی همزمان
  .refine((b) => b.archived === undefined || b.stockDelta === undefined, {
    path: ["archived"],
    error: "بایگانی و مقدار ورود با هم فرستاده نمی‌شوند",
  })
  // بدون ورود، «تأمین‌کننده» به هیچ حرکتی نمی‌چسبد و بی‌صدا گم می‌شد — پس `400`
  .refine((b) => b.stockDelta !== undefined || (b.supplier === undefined && b.unitPurchasePrice === undefined), {
    path: ["supplier"],
    error: "تأمین‌کننده و قیمت خرید فقط همراه ورود کالا فرستاده می‌شوند",
  })
  .refine((b) => b.stockDelta !== undefined || (b.lotCode === undefined && b.expiresAt === undefined), {
    path: ["lotCode"],
    error: "بچ و انقضا فقط همراه ورود کالا فرستاده می‌شوند",
  })
  // در ویرایش جزئی فقط وقتی چک می‌شود که دستِ‌کم یکی از دو فیلد آمده باشد
  .refine(
    (b) => (b.purchaseUnit === undefined && b.packRatio === undefined ? true : packPair(b)),
    packPairError,
  )

/**
 * نسخهٔ مصرفی خدمت (طرح `5b`) — جایگزینی کامل، مثل `PUT /shift-schedule`.
 * ویرایشگر یک جدول است، پس حالت نیمه‌نوشته نمی‌سازیم.
 */
export const serviceRecipePutSchema = z.object({
  items: z
    .array(
      z.object({
        itemId: z.uuid({ error: "قلم مصرفی نامعتبر است" }),
        qty: qty3("مقدار نسخه", 10_000).refine((v) => v > 0, { error: "مقدار نسخه باید مثبت باشد" }),
      }),
    )
    .max(50, { error: "حداکثر ۵۰ قلم در نسخهٔ هر خدمت" }),
})

/** دریافت وجه یا تخفیف مدیر روی یک نوبت (طرح `8b`) */
export const paymentCreateSchema = z
  .object({
    appointmentId: z.uuid({ error: "نوبت نامعتبر است" }).optional(),
    /**
     * خدمتِ بی‌نوبت (فاز ۲): سرور همان لحظه یک نوبتِ `done` برایش می‌سازد و
     * ردیف را روی آن می‌نشاند، تا بدهیِ مراجعِ بی‌نوبت هم از ریلِ صندوق گرفتنی باشد
     */
    serviceRecordId: z.uuid({ error: "خدمت نامعتبر است" }).optional(),
    /**
     * پرداختِ بدون نوبت (۲۰۲۶-۱۰-۱۰، فقط مدیر): سرور یک نوبتِ `done`ِ بی‌خدمت
     * با همان توضیح می‌سازد تا پول در دفترِ همان روز بنشیند
     */
    patientId: z.uuid({ error: "بیمار نامعتبر است" }).optional(),
    kind: z.enum(paymentKind.enumValues, { error: "نوع ردیف نامعتبر است" }).default("payment"),
    method: z.enum(paymentMethod.enumValues, { error: "روش پرداخت نامعتبر است" }).nullable().optional(),
    amount: rial("مبلغ").refine((v) => v > 0, { error: "مبلغ باید بزرگ‌تر از صفر باشد" }),
    /** نادیده — نوع `payment_receipt` بازنشسته است (Owner ۲۰۲۶-۱۲-۰۵)؛ هرگز صف نمی‌شود. */
    smsReceipt: z.boolean().optional(),
    /** سررسید چک یا نسیه (۲۰۲۶-۰۸-۱۷) — آینهٔ قیدِ `payments_due_date_matches_method` */
    dueDate: isoDateOnly.nullable().optional(),
    /** شمارهٔ چک یا ارجاع بیرونی؛ نسیه معمولاً ندارد */
    reference: nonEmpty("شماره سند نمی‌تواند خالی باشد").nullable().optional(),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").nullable().optional(),
    /**
     * روزِ صندوقی که پول در آن گرفته شده (۲۰۲۶-۱۰-۰۵). خالی یعنی امروز. منشی
     * تا ۷ روز عقب (ص0)؛ قدیمی‌تر فقط مدیر. روزِ بسته نیاز به بازکردن دارد.
     */
    cashDay: isoDateOnly.optional(),
    /** دلیل ثبت دیرهنگام / واریزی جامانده — وقتی cashDay < امروز اجباری است (ص0) */
    lateReason: nonEmpty("دلیل ثبت دیرهنگام نمی‌تواند خالی باشد").optional(),
  })
  .refine((b) => [b.appointmentId, b.serviceRecordId, b.patientId].filter(Boolean).length === 1, {
    path: ["appointmentId"],
    error: "نوبت نامعتبر است",
  })
  .refine((b) => !b.patientId || b.kind === "payment", {
    path: ["kind"],
    error: "بدون نوبت فقط دریافت وجه ثبت می‌شود",
  })
  // بدون روش، ردیفِ پرداخت/استرداد در گزارش صندوق بی‌هویت می‌ماند؛ تخفیف روش ندارد
  // (آینهٔ قید DB: «تخفیف = بدون روش»)
  .refine((b) => (b.kind === "discount" ? !b.method : Boolean(b.method)), {
    path: ["method"],
    error: "پرداخت و استرداد باید روش داشته باشند و تخفیف نباید روش بگیرد",
  })
  // چکِ بی‌سررسید پیگیری‌ناپذیر است، و «نقدیِ سررسیددار» معنایی ندارد
  .refine((b) => isDeferredMethod(b.method) === Boolean(b.dueDate), {
    path: ["dueDate"],
    error: "چک و نسیه باید سررسید داشته باشند و بقیهٔ روش‌ها نباید بگیرند",
  })

/** دریافتیِ دوره (v1.30) — هر قسط یک ردیفِ دفتر است، نه بازنویسیِ یک عدد */
export const packagePaymentCreateSchema = z
  .object({
    amount: rial("مبلغ").refine((v) => v > 0, { error: "مبلغ باید بزرگ‌تر از صفر باشد" }),
    method: z.enum(paymentMethod.enumValues, { error: "روش پرداخت نامعتبر است" }),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").nullable().optional(),
    /** روزِ صندوقِ دریافتی (v2.00) — همان قاعدهٔ `POST /payments`؛ خالی = امروز */
    cashDay: isoDateOnly.optional(),
    /** دلیل ثبت دیرهنگام — وقتی cashDay < امروز اجباری است (ص0) */
    lateReason: nonEmpty("دلیل ثبت دیرهنگام نمی‌تواند خالی باشد").optional(),
    /**
     * سررسید چک یا نسیه. خالی مجاز است و آن قسط تا وقتی سررسید نگیرد وارد
     * تسویه نمی‌شود. روشِ نقدی سررسید نمی‌گیرد.
     */
    dueDate: isoDateOnly.nullable().optional(),
  })
  .refine((b) => !b.dueDate || isDeferredMethod(b.method), {
    path: ["dueDate"],
    error: "فقط چک و نسیه سررسید می‌گیرند",
  })

/** ویرایشِ یک دریافتیِ دوره (فقط مدیر، v2.00) — آینهٔ `paymentDayPatchSchema` */
export const packagePaymentPatchSchema = z
  .object({
    cashDay: isoDateOnly.optional(),
    amount: rial("مبلغ").refine((v) => v > 0, { error: "مبلغ باید بزرگ‌تر از صفر باشد" }).optional(),
    method: z.enum(paymentMethod.enumValues, { error: "روش پرداخت نامعتبر است" }).optional(),
    dueDate: isoDateOnly.nullable().optional(),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
  .refine((b) => b.dueDate == null || b.method === undefined || isDeferredMethod(b.method), {
    path: ["dueDate"],
    error: "فقط چک و نسیه سررسید می‌گیرند",
  })

// اسکیماهای اتاق حذف شدند (۲۰۲۶-۰۸-۰۹) — تداخل نوبت فقط بر مبنای ارائه‌دهنده است

// نوبت — بازه نیم‌باز [starts_at, ends_at)؛ offset مجاز است تا کلاینت +03:30 بفرستد
const appointmentTimes = {
  startsAt: z.iso.datetime({ offset: true, error: "زمان شروع نامعتبر است" }),
  endsAt: z.iso.datetime({ offset: true, error: "زمان پایان نامعتبر است" }),
}
type TimeSpan = { startsAt?: string; endsAt?: string }
const endAfterStart = (b: TimeSpan) =>
  !b.startsAt || !b.endsAt || Date.parse(b.endsAt) > Date.parse(b.startsAt)
// بدون سقف، یک تاریخ اشتباه اتاق را ماه‌ها اشغال می‌کرد
const withinMaxDuration = (b: TimeSpan) =>
  !b.startsAt || !b.endsAt || Date.parse(b.endsAt) - Date.parse(b.startsAt) <= MAX_APPOINTMENT_MS
const endError = { path: ["endsAt"], error: "زمان پایان باید بعد از شروع باشد" }
const durationError = { path: ["endsAt"], error: "طول نوبت نمی‌تواند بیش از ۱۲ ساعت باشد" }

// پیش‌پرداخت و ترجیح یادآوری (تصمیم مالک ۲۰۲۶-۰۸-۰۹) — هر سه اختیاری‌اند و
// پیش‌فرضشان خاموش است. پیش‌پرداخت فقط ثبت می‌شود و به تسویه وصل نیست.
const appointmentExtras = {
  /** توضیحِ نوبت (۲۰۲۶-۱۰-۱۰) — جای انتخاب خدمت؛ خالی یعنی بدون توضیح */
  note: z
    .string()
    .trim()
    .max(500, { error: "توضیح نوبت بیش از حد بلند است" })
    .transform((v) => v || null)
    .nullable()
    .optional(),
  prepaidAmount: rial("پیش‌پرداخت").optional(),
  /** ص2: روش پرداخت بیعانه — هنگام ثبت/افزایش پیش‌پرداخت الزامی است */
  depositMethod: z.enum(paymentMethod.enumValues, { error: "روش پرداخت بیعانه نامعتبر است" }).optional(),
  /** ص2: دلیل ثبت دیرهنگام بیعانه روی روز نوبت */
  depositLateReason: z
    .string()
    .trim()
    .min(1, { error: "دلیل ثبت دیرهنگام بیعانه الزامی است" })
    .max(500, { error: "دلیل ثبت دیرهنگام بیش از حد بلند است" })
    .optional(),
  remindSms: z.boolean().optional(),
  remindWhatsapp: z.boolean().optional(),
}

export const appointmentCreateSchema = z
  .object({
    patientId: z.uuid({ error: "بیمار نامعتبر است" }),
    // نوبت فقط «خالی با توضیح» است (تصمیم مالک ۲۰۲۶-۱۰-۱۰): خدمت داخل اتاق ثبت
    // می‌شود، پس `serviceId` و خدمت همراه دیگر پذیرفته نمی‌شوند (کلید اضافه دور ریخته می‌شود)
    providerId: z.uuid({ error: "ارائه‌دهنده را انتخاب کنید" }),
    ...appointmentTimes,
    status: z.enum(appointmentStatus.enumValues, { error: "وضعیت نوبت نامعتبر است" }).optional(),
    /** یادآوری‌ای که با گرفتن این نوبت بسته می‌شود (همان تراکنش) */
    recallId: z.uuid({ error: "یادآوری نامعتبر است" }).optional(),
    ...appointmentExtras,
    /**
     * «مراجع خود لاین» (v2.06): بدون خدمت و بدون اثر حسابداری؛ توضیح اختیاری است.
     * بدون این پرچم توضیح همچنان اجباری است (v1.98).
     */
    ownLineClient: z.boolean().optional(),
    note: z
      .string()
      .trim()
      .max(500, { error: "توضیح نوبت بیش از حد بلند است" })
      .optional()
      .nullable()
      .transform((v) => {
        if (v == null) return null
        const t = v.trim()
        return t.length ? t : null
      }),
    custom,
  })
  .superRefine((data, ctx) => {
    if (!data.ownLineClient && !data.note) {
      ctx.addIssue({ code: "custom", message: "توضیح نوبت را بنویسید", path: ["note"] })
    }
    if (data.ownLineClient && (data.prepaidAmount ?? 0) > 0) {
      ctx.addIssue({
        code: "custom",
        message: "نوبت مراجع خود لاین پیش‌پرداخت نمی‌گیرد",
        path: ["prepaidAmount"],
      })
    }
    // ص4: new prepaid must carry a till method (no new methodless prepaid)
    if ((data.prepaidAmount ?? 0) > 0 && !data.depositMethod) {
      ctx.addIssue({
        code: "custom",
        message: "روش پرداخت پیش‌پرداخت الزامی است",
        path: ["depositMethod"],
      })
    }
  })
  .refine(endAfterStart, endError)
  .refine(withinMaxDuration, durationError)

// بازه فقط جزئی هم می‌تواند بیاید؛ ترکیب با مقدار فعلی ردیف در route چک می‌شود
export const appointmentPatchSchema = z
  .object({
    providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }).nullable().optional(),
    startsAt: appointmentTimes.startsAt.optional(),
    endsAt: appointmentTimes.endsAt.optional(),
    status: z.enum(appointmentStatus.enumValues, { error: "وضعیت نوبت نامعتبر است" }).optional(),
    // دلیل لغو یا غیبت (v1.17) — یکی از چهار گزینهٔ ثابت، یا متن آزادِ «دیگر»
    cancelReason: z
      .string()
      .trim()
      .min(1, { error: "دلیل لغو را انتخاب کنید" })
      .max(200, { error: "دلیل لغو بیش از حد بلند است" })
      .nullable()
      .optional(),
    /**
     * T-19 / owner: روشن‌کردن پرچم فقط با مالکیت هم‌لاین (گارد در route).
     * خاموش‌کردن همیشه مجاز است.
     */
    ownLineClient: z.boolean().optional(),
    ...appointmentExtras,
    custom,
    /**
     * جابه‌جاییِ مدیر (v2.00): پرداخت‌های این نوبت که در روزِ قبلیِ نوبت ثبت شده‌اند
     * هم به صندوقِ روزِ تازه می‌روند. پرداختِ روزهای دیگر (بدهیِ بعداً گرفته‌شده) می‌ماند.
     */
    movePayments: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.ownLineClient && (data.prepaidAmount ?? 0) > 0) {
      ctx.addIssue({
        code: "custom",
        message: "نوبت مراجع خود لاین پیش‌پرداخت نمی‌گیرد",
        path: ["prepaidAmount"],
      })
    }
    // depositMethod optional on PATCH: route reuses custom.deposit.method;
    // raise without any method still 400 inside ensure*Hold. Lower-as-secretary
    // must reach the 409 permission check, not die on this refine first.
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
  .refine(endAfterStart, endError)
  .refine(withinMaxDuration, durationError)

// برنامهٔ شیفت هفتگی — جایگزینی کامل. سقف طول جلوی بدنهٔ غول‌آسا را می‌گیرد:
// حداکثر منطقی = تعداد پزشک‌ها × ۷ روز × تعداد شیفت‌ها
export const shiftScheduleSchema = z.object({
  assignments: z
    .array(
      z.object({
        providerId: z.uuid({ error: "پزشک نامعتبر است" }),
        weekday: z
          .int({ error: "روز هفته باید عدد صحیح باشد" })
          .min(0, { error: "روز هفته نامعتبر است" })
          .max(6, { error: "روز هفته نامعتبر است" }),
        shiftKey: z.string().max(32, { error: "شیفت نامعتبر است" }),
      }),
    )
    .max(500, { error: "تعداد خانه‌های برنامه بیش از حد زیاد است" }),
})

// ── تنظیمات کلینیک (`tenants.config`) ───────────────────────────────────────
// شکل، همانی است که `parseSchedule` می‌خواند بعلاوهٔ `magazine_base_url` که
// `magazineUrl` می‌خواند — چیز دیگری در این ستون خوانده نمی‌شود.
//
// چرا اعتبارسنجی اینجا سخت‌گیر است در حالی که `parseSchedule` هر خرابی را
// بی‌صدا به پیش‌فرض برمی‌گرداند: همان بی‌صدایی یعنی فرمِ تنظیمات «ذخیره شد»
// می‌گفت و مقدارِ نامعتبر هیچ‌وقت اعمال نمی‌شد. مرزِ ورودی باید خطا بدهد.
const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, { error: "ساعت باید به شکل HH:mm باشد" })

export const tenantSettingsSchema = z.object({
  shifts: z
    .array(
      z
        .object({
          key: z
            .string()
            .trim()
            .min(1, { error: "کلید شیفت الزامی است" })
            .max(32, { error: "کلید شیفت بیش از حد بلند است" }),
          label: z
            .string()
            .trim()
            .min(1, { error: "نام شیفت الزامی است" })
            .max(32, { error: "نام شیفت بیش از حد بلند است" }),
          from: hhmm,
          to: hhmm,
        })
        .refine((s) => s.from < s.to, { error: "پایان شیفت باید بعد از شروع باشد" }),
    )
    .min(1, { error: "دست‌کم یک شیفت لازم است" })
    .max(6, { error: "تعداد شیفت‌ها بیش از حد زیاد است" })
    // کلید تکراری را `parseSchedule` دور می‌ریزد و `shift_assignments` به شیفتِ
    // ناپیدا می‌خورد — پس همین‌جا رد می‌شود
    .refine((rows) => new Set(rows.map((s) => s.key)).size === rows.length, {
      error: "کلید شیفت‌ها باید یکتا باشد",
    }),
  closedWeekdays: z
    .array(
      z
        .int({ error: "روز هفته باید عدد صحیح باشد" })
        .min(0, { error: "روز هفته نامعتبر است" })
        .max(6, { error: "روز هفته نامعتبر است" }),
    )
    .max(7, { error: "روزهای تعطیل نامعتبر است" }),
  closedDates: z.array(isoDateOnly).max(200, { error: "تعداد تعطیلی‌ها بیش از حد زیاد است" }),
  load: z
    .object({
      quiet: int4("مرز خلوت"),
      busy: int4("مرز شلوغ"),
      reference: int4("مبنای نمایش").min(1, { error: "مبنای نمایش باید بزرگ‌تر از صفر باشد" }),
    })
    // مرز وارونه سطح «متوسط» را ناممکن می‌کند (همان قاعدهٔ `parseSchedule`)
    .refine((l) => l.busy > l.quiet, { error: "مرز شلوغ باید بزرگ‌تر از مرز خلوت باشد" }),
  /** پایهٔ نشانی مجله؛ خالی یعنی برگشت به `MAGAZINE_BASE_URL` محیط */
  magazineBaseUrl: z
    .string()
    .trim()
    .max(200, { error: "نشانی بیش از حد بلند است" })
    .refine((v) => v === "" || /^https?:\/\/\S+$/.test(v), { error: "نشانی مجله نامعتبر است" }),
})

// ── دوره‌های خدمت (CONTRACTS §2: packages / patient_packages) ────────────────

/** یک قلم دوره (v1.16): چند جلسه از یک خدمت */
const packageItem = z.object({
  serviceId: z.uuid({ error: "خدمت نامعتبر است" }),
  // سقف بالا: یک دورهٔ هزارجلسه‌ای اشتباه تایپی است، نه واقعیت کلینیک
  sessions: z
    .int({ error: "تعداد جلسات باید عدد صحیح باشد" })
    .min(1, { error: "هر خدمت حداقل یک جلسه دارد" })
    .max(200, { error: "تعداد جلسات بیش از حد زیاد است" }),
})

export const packageCreateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, { error: "نام دوره لازم است" })
    .max(120, { error: "نام دوره بیش از حد بلند است" }),
  // یک دوره می‌تواند چند خدمت داشته باشد؛ خدمت تکراری همان‌جا رد می‌شود چون
  // جدول یکتایی `(tenant, package, service)` دارد
  items: z
    .array(packageItem)
    .min(1, { error: "دوره حداقل یک خدمت دارد" })
    .max(20, { error: "تعداد خدمت‌های دوره بیش از حد زیاد است" })
    .refine(
      (rows) => new Set(rows.map((r) => r.serviceId)).size === rows.length,
      { error: "هر خدمت فقط یک‌بار در دوره می‌آید" },
    ),
  price: rial("قیمت دوره"),
  /** ارائه‌دهندهٔ مسئول (۲۰۲۶-۱۰-۱۱) — پولِ دوره با قرارداد او تسویه می‌شود */
  providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }).nullable().optional(),
})

export const packagePatchSchema = z
  .object({
    name: packageCreateSchema.shape.name.optional(),
    // آمدنش یعنی **جایگزینی کامل** قلم‌ها، مثل `PUT /services/:id/recipe`
    items: packageCreateSchema.shape.items.optional(),
    price: rial("قیمت دوره").optional(),
    providerId: packageCreateSchema.shape.providerId,
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

/**
 * فروش دوره به بیمار (v2.00): دوره با دریافتیِ صفر شروع می‌شود و پول فقط از مسیرِ
 * قسط می‌آید. `price` قیمتِ فروش خالص است (یا از تخفیف‌ها مشتق می‌شود).
 * LAZ-69: `discountShared` / `discountClinic` — پیش‌فرض markdown بدون typed = shared.
 * `strict` تا کلاینتِ قدیمی که `paidAmount` می‌فرستد بی‌صدا پولش گم نشود.
 */
export const patientPackageCreateSchema = z.strictObject(
  {
    patientId: z.uuid({ error: "بیمار نامعتبر است" }),
    packageId: z.uuid({ error: "دوره نامعتبر است" }),
    price: rial("قیمت فروش").refine((v) => v > 0, { error: "قیمت فروش باید بزرگ‌تر از صفر باشد" }).optional(),
    discountShared: rial("تخفیف مشترک").optional(),
    discountClinic: rial("تخفیف کلینیک").optional(),
  },
  {
    error: (issue) =>
      issue.code === "unrecognized_keys" ? "دریافتی دوره را بعد از فعال‌کردن، از «ثبت پرداخت» بزنید" : undefined,
  },
)

/** ثبت دریافتیِ بعدی روی دورهٔ فروخته‌شده (قسط) */
export const patientPackagePatchSchema = z.object({
  paidAmount: rial("مبلغ دریافتی"),
})

// ── API بیرونی (CONTRACTS §3) ────────────────────────────────────────────────
// نام فیلدها عمداً snake_case است: قرارداد §3 بدنه را همین‌طور تعریف کرده و
// دو سشن مصرف‌کننده روی همان mock ساخته‌اند. داخل هسته camelCase می‌ماند.

// اسلاگ در نشانی می‌نشیند — فاصله و کاراکترهای مسیر ممنوع (فارسی مجاز است)
const articleSlug = z
  .string()
  .trim()
  .min(1, { error: "اسلاگ الزامی است" })
  .max(200, { error: "اسلاگ بیش از حد بلند است" })
  .refine((s) => !/[\s/?#%]/.test(s), { error: "اسلاگ نباید فاصله یا کاراکتر نشانی داشته باشد" })

// متن مقاله بلند است ولی نه بی‌کران — سقف تقریباً معادل صد صفحه
const bodyMd = z
  .string()
  .trim()
  .min(1, { error: "متن مقاله الزامی است" })
  .max(200_000, { error: "متن مقاله بیش از حد بلند است" })

const seo = z.object({
  meta_title: z.string().trim().max(300).optional(),
  meta_description: z.string().trim().max(1000).optional(),
  keywords: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
})

const articleFields = {
  slug: articleSlug,
  title: nonEmpty("عنوان مقاله الزامی است"),
  body_md: bodyMd,
  excerpt: z.string().trim().max(2000).nullable().optional(),
  // حرف لاین (مثل `G`) — نگاشت به `service_line_id` در route؛ کد ناموجود یعنی خطا
  service_line_code: z.string().trim().min(1).max(10).nullable().optional(),
  publish_at: z.iso.datetime({ offset: true, error: "زمان انتشار نامعتبر است" }),
  seo: seo.optional(),
}

/** §3: پاسخ `201 {id, url}` و `status = scheduled` — پس `publish_at` اجباری است */
export const magazineArticleCreateSchema = z.object(articleFields)

export const magazineArticlePatchSchema = z
  .object({
    slug: articleFields.slug.optional(),
    title: articleFields.title.optional(),
    body_md: articleFields.body_md.optional(),
    excerpt: articleFields.excerpt,
    service_line_code: articleFields.service_line_code,
    publish_at: articleFields.publish_at.nullable().optional(),
    seo: articleFields.seo,
    // راه بازگرداندن مقاله از انتشار — بدون آن مصرف‌کننده هیچ راهی برای عقب‌کشیدن ندارد
    status: z.enum(["draft", "scheduled", "published"], { error: "وضعیت مقاله نامعتبر است" }).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

// شمارنده‌های آماری فقط افزوده می‌شوند (نه مقداردهی مستقیم) — سایت باید دسته‌ای بفرستد
const counter = (label: string) =>
  z
    .int({ error: `${label} باید عدد صحیح باشد` })
    .min(0, { error: `${label} نمی‌تواند منفی باشد` })
    .max(100_000, { error: `${label} بیش از حد بزرگ است` })
    .optional()

export const magazineArticleEventsSchema = z
  .object({
    views: counter("بازدید"),
    cta_clicks: counter("کلیک"),
    read_seconds: counter("ثانیه مطالعه"),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    error: "حداقل یک شمارنده لازم است",
  })
  .refine((b) => (b.read_seconds ?? 0) === 0 || (b.views ?? 0) > 0, {
    path: ["read_seconds"],
    // بدون این، مخرج میانگین جا می‌ماند و `avg_read_seconds` بی‌معنا بزرگ می‌شود
    error: "ثانیه مطالعه فقط همراه بازدید ثبت می‌شود",
  })

/** ساخت کاربر — رمز حداقل هشت کاراکتر (همان سقفی که مالک برای dev پذیرفت) */
export const userCreateSchema = z.object({
  name: nonEmpty("نام کاربر الزامی است"),
  phone: nonEmpty("شماره تماس الزامی است"),
  password: z
    .string()
    .min(8, { error: "رمز باید حداقل هشت کاراکتر باشد" })
    .max(200, { error: "رمز بیش از حد بلند است" }),
  role: z.enum(["management", "secretary", "line", "sales"], { error: "نقش نامعتبر است" }),
  lineId: z.uuid({ error: "لاین نامعتبر است" }).nullish(),
  /** ارائه‌دهندهٔ درمانیِ همین حساب (v1.41) — خالی یعنی این حساب درمان نمی‌کند */
  providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }).nullish(),
})

/** بازنشانی رمز توسط مالک — همان قاعدهٔ رمزِ ساخت کاربر */
export const userPasswordResetSchema = userCreateSchema.pick({ password: true })

/** نقش و رمز عمداً نیستند — دیتابیس هم اجازهٔ تغییرشان را به اپ نمی‌دهد */
export const userPatchSchema = z
  .object({
    name: nonEmpty("نام کاربر الزامی است").optional(),
    phone: nonEmpty("شماره تماس الزامی است").optional(),
    lineId: z.uuid({ error: "لاین نامعتبر است" }).nullable().optional(),
    /** اتصال یا قطعِ ارائه‌دهنده (v1.41) — `null` یعنی این حساب دیگر درمان نمی‌کند */
    providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }).nullable().optional(),
    /** فعال‌سازی دوبارهٔ حساب غیرفعال‌شده */
    active: z.boolean().optional(),
    /** تب‌های پنهان: از منو برداشته می‌شوند و آدرس مستقیم به صفحهٔ اول برمی‌گردد. مجوز نقش API سر جایش می‌ماند */
    hiddenTabs: z
      .array(z.string().regex(/^\/[a-z0-9/-]{0,40}$/, { error: "مسیر تب نامعتبر است" }))
      .max(40, { error: "فهرست تب‌ها بیش از حد بلند است" })
      .optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const apiTokenCreateSchema = z.object({
  name: nonEmpty("نام توکن الزامی است"),
  scope: z.enum(["magazine", "baryon", "sms_cron", "reports_ro"], { error: "دامنه دسترسی نامعتبر است" }),
})

export const apiTokenPatchSchema = z.object({
  active: z.boolean({ error: "وضعیت فعال بودن نامعتبر است" }),
})

export const recallResolveSchema = z.object({
  // `booked` فقط در تراکنش ثبت نوبت ساخته می‌شود؛ این مسیر انصراف دستی است.
  state: z.literal("dismissed", { error: "وضعیت نامعتبر است" }),
  resolution: nonEmpty("دلیل انصراف را بنویسید").max(2000, "دلیل انصراف بیش از حد طولانی است"),
})

export const recallEventCreateSchema = z.object({
  kind: z.enum(["call", "sms", "whatsapp", "result"], {
    error: "نوع اقدام نامعتبر است",
  }),
  outcome: z
    .enum(["answered", "no_answer", "switched_off", "wrong_number", "callback"], {
      error: "نتیجه تماس نامعتبر است",
    })
    .optional(),
  note: nonEmpty("یادداشت نمی‌تواند خالی باشد").max(2000, "یادداشت بیش از حد بلند است").optional(),
  nextContactAt: z.iso
    .datetime({ offset: true, error: "زمان تماس بعدی نامعتبر است" })
    .optional(),
  assigneeId: z.uuid({ error: "مسئول پیگیری نامعتبر است" }).optional(),
}).superRefine((value, ctx) => {
  if (value.kind === "call" && !value.outcome) {
    ctx.addIssue({ code: "custom", path: ["outcome"], message: "نتیجه تماس را انتخاب کنید" })
  }
  if (value.kind !== "call" && (value.outcome || value.nextContactAt || value.assigneeId)) {
    ctx.addIssue({ code: "custom", path: ["kind"], message: "جزئیات نتیجه فقط برای تماس است" })
  }
  // `assigneeId` برای تماس اختیاری است (۲۰۲۶-۰۹-۳۰): سرور تماس‌گیرنده را همان
  // کاربرِ ثبت‌کننده می‌گذارد
  if (value.outcome === "callback" && !value.nextContactAt) {
    ctx.addIssue({ code: "custom", path: ["nextContactAt"], message: "زمان تماس بعدی را مشخص کنید" })
  }
  if (value.outcome !== "callback" && value.nextContactAt) {
    ctx.addIssue({ code: "custom", path: ["nextContactAt"], message: "زمان بعدی فقط برای تماس مجدد است" })
  }
})

/**
 * تعویق پیگیری (v1.32) — «گفت ماه بعد زنگ بزن». وضعیت اصلی `snoozed` و
 * سررسید جلو می‌رود؛ بدون این، یادآوری برای همیشه در صفِ همین هفته می‌ماند.
 * «چند روز» است نه تاریخ: مبنا ساعتِ **سرور** می‌ماند و ساعتِ منحرفِ مرورگر
 * روی سررسید نمی‌نشیند (یافتهٔ بازبینی).
 */
export const recallSnoozeSchema = z.object({
  days: z
    .number({ error: "تعداد روز نامعتبر است" })
    .int({ error: "تعداد روز باید صحیح باشد" })
    .min(1, { error: "تعویق دست‌کم یک روز است" })
    .max(366, { error: "تعویق بیش از یک سال ممکن نیست" }),
})

const recallSnoozeDaysSchema = recallSnoozeSchema.shape.days

/**
 * ویرایش برنامهٔ پیگیری: اولویت/مسئول صرفاً فراداده‌اند؛ فقط `days` یا
 * `nextContactAt` وضعیت را موکول و سررسید را جابه‌جا می‌کند.
 */
export const recallPatchSchema = z
  .object({
    priority: z.enum(["normal", "high", "urgent"], { error: "اولویت نامعتبر است" }).optional(),
    assigneeId: z.uuid({ error: "مسئول پیگیری نامعتبر است" }).optional(),
    nextContactAt: z.iso
      .datetime({ offset: true, error: "زمان تماس بعدی نامعتبر است" })
      .optional(),
    // برای دکمه‌های سریع نسخه‌های قبلی API نگه داشته شده است.
    days: recallSnoozeDaysSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.priority === undefined &&
      value.assigneeId === undefined &&
      value.nextContactAt === undefined &&
      value.days === undefined
    ) {
      ctx.addIssue({ code: "custom", message: "حداقل یک تغییر لازم است" })
    }
    if (value.nextContactAt !== undefined && value.days !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["nextContactAt"],
        message: "زمان تماس بعدی و تعداد روز را هم‌زمان نفرستید",
      })
    }
  })

// --- بازاریابی (`CONTRACTS v1.19` جدول‌ها را ساخت؛ اینجا فقط ورودی‌ها) ---

/**
 * `won` عمداً در هیچ اسکیمای ورودیِ وضعیت نیست: پایگاه داده «برنده» را دقیقاً
 * هم‌ارزِ داشتنِ `converted_patient_id` می‌داند (`leads_won_has_patient`)، پس
 * تنها راهِ رسیدن به آن `POST /leads/:id/convert` است. پذیرفتنش اینجا یعنی
 * درخواستی که همیشه با خطای `CHECK` پایگاه داده می‌ترکد.
 */
const WRITABLE_LEAD_STATUS = ["new", "contacted", "consulted", "lost"] as const

const leadFields = {
  name: nonEmpty("نام سرنخ الزامی است"),
  phone: nonEmpty("شماره تماس نمی‌تواند خالی باشد").nullish(),
  source: z.enum(leadSource.enumValues, { error: "منبع سرنخ نامعتبر است" }).optional(),
  campaignId: z.uuid({ error: "کمپین نامعتبر است" }).nullish(),
  serviceId: z.uuid({ error: "خدمت نامعتبر است" }).nullish(),
  lineId: z.uuid({ error: "لاین نامعتبر است" }).nullish(),
  ownerUserId: z.uuid({ error: "کارشناس فروش نامعتبر است" }).nullish(),
  // `offset: true` مثل نوبت‌ها — کلاینت می‌تواند `+03:30` بفرستد
  nextFollowUpAt: z.iso.datetime({ offset: true, error: "زمان پیگیری بعدی نامعتبر است" }).nullish(),
  note: nonEmpty("یادداشت نمی‌تواند خالی باشد").nullish(),
  /** تیکِ «بسپار به منشی» — صفِ پیگیریِ منشی فقط همین‌ها را نشان می‌دهد */
  forReception: z.boolean({ error: "مقدار نامعتبر است" }).optional(),
}

export const leadCreateSchema = z.object(leadFields)

/**
 * ورودِ گروهیِ لیستِ شماره — خروجیِ هر کمپین.
 *
 * متنِ خام می‌آید نه آرایهٔ ردیف: تجزیه سمتِ سرور است (`parseLeadLines`) تا
 * گزارشِ «کدام خط نامفهوم بود» از همان جایی بیاید که ردیف را می‌سازد.
 * سقفِ `۲۰۰۰۰` نویسه حدوداً هزار خط است — بالاتر از هر لیستی که دستی `paste`
 * می‌شود و پایین‌تر از تراکنشی که پایگاه داده را نگه دارد.
 */
/** منبع‌هایی که آدم می‌تواند انتخاب کند — همه جز `sms` که مالِ سرور است */
type ManualLeadSource = Exclude<(typeof leadSource.enumValues)[number], "sms">
const manualLeadSources = leadSource.enumValues.filter(
  (v): v is ManualLeadSource => v !== "sms",
) as [ManualLeadSource, ...ManualLeadSource[]]

export const leadBulkSchema = z.object({
  /**
   * ⚠️ عمداً `nonEmpty` نیست: آن کمکی سقفِ ۲۰۰۰ نویسه دارد **با همان پیامِ
   * «خالی است»**، پس لیستِ پانصدتاییِ واقعی «فهرست شماره‌ها خالی است» می‌گرفت —
   * پیامی که کاربر هرگز نمی‌توانست از آن بفهمد چه شده. ۲۰۰۰۰ نویسه حدوداً هزار
   * خط است: بالاتر از هر لیستی که دستی `paste` می‌شود و پایین‌تر از تراکنشی که
   * پایگاه داده را نگه دارد.
   */
  text: z
    .string()
    .trim()
    .min(1, { error: "فهرست شماره‌ها خالی است" })
    .max(20_000, { error: "فهرست بیش از حد بلند است — تکه‌تکه بفرست" }),
  /**
   * `sms` عمداً بیرون است (v1.49): آن منبع یعنی «پاسخ به کد `CTA` کمپین» و
   * فقط **سرور** هنگام تبدیل پیامِ ورودی می‌گذاردش. اگر دستی هم انتخاب‌شدنی
   * بود، ورودِ گروهیِ یک فهرستِ خریداری‌شده در ترکیبِ منبعِ داشبورد به‌جای
   * «پاسخ کمپین» می‌نشست و نرخ پاسخ را تورم می‌داد.
   */
  source: z.enum(manualLeadSources, { error: "منبع سرنخ نامعتبر است" }),
  campaignId: z.uuid({ error: "کمپین نامعتبر است" }).nullish(),
  note: nonEmpty("یادداشت نمی‌تواند خالی باشد").nullish(),
})

export const leadPatchSchema = z
  .object({
    ...leadFields,
    name: leadFields.name.optional(),
    status: z.enum(WRITABLE_LEAD_STATUS, { error: "وضعیت سرنخ نامعتبر است" }).optional(),
    lostReason: nonEmpty("دلیل ازدست‌رفتن نمی‌تواند خالی باشد").nullish(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
  // بدون دلیل، «ازدست‌رفته» فقط یک عدد در قیف است و هیچ‌چیز برای یادگیری ندارد
  .refine((b) => b.status !== "lost" || Boolean(b.lostReason), {
    path: ["lostReason"],
    error: "برای بستن سرنخ، دلیل ازدست‌رفتن لازم است",
  })
  // و برعکسش: سرنخِ باز نباید «دلیل ازدست‌رفتن» بگیرد، وگرنه ردیفی می‌ماند که
  // وضعیتش می‌گوید زنده است و ستونش می‌گوید مرده
  .refine((b) => !b.lostReason || b.status === "lost", {
    path: ["lostReason"],
    error: "دلیل ازدست‌رفتن فقط همراه وضعیت «سرد شده» معنی دارد",
  })

/**
 * تبدیل سرنخ به بیمار. یا `patientId` بیمار موجود می‌آید (کسی که قبلاً پرونده
 * داشته و دوباره از تبلیغ آمده)، یا فیلدهای مالکیت برای ساخت پروندهٔ تازه.
 * هر دو با هم بی‌معناست — کد بیمارِ ساخته‌نشده مالک نمی‌خواهد.
 */
export const leadConvertSchema = z
  .object({
    patientId: z.uuid({ error: "بیمار نامعتبر است" }).optional(),
    originLineId: z.uuid({ error: "لاین مالک نامعتبر است" }).nullish(),
    originProviderId: z.uuid({ error: "ارائه‌دهندهٔ مالک نامعتبر است" }).nullish(),
    birthDate: isoDateOnly.nullish(),
  })
  .refine((b) => !b.patientId || (!b.originLineId && !b.originProviderId && !b.birthDate), {
    error: "برای بیمار موجود، اطلاعات پروندهٔ تازه فرستاده نمی‌شود",
  })

export const leadEventCreateSchema = z.object({
  kind: z.enum(leadEventKind.enumValues, { error: "نوع رویداد نامعتبر است" }),
  note: nonEmpty("یادداشت نمی‌تواند خالی باشد").nullish(),
})

const campaignFields = {
  name: nonEmpty("نام کمپین الزامی است"),
  channel: z.enum(campaignChannel.enumValues, { error: "کانال کمپین نامعتبر است" }),
  startsAt: z.iso.datetime({ offset: true, error: "زمان شروع نامعتبر است" }),
  /** خالی یعنی هنوز باز است */
  endsAt: z.iso.datetime({ offset: true, error: "زمان پایان نامعتبر است" }).nullish(),
  cost: rial("هزینهٔ کمپین").optional(),
  audienceSize: int4("شمار مخاطب").nullish(),
  note: nonEmpty("یادداشت نمی‌تواند خالی باشد").nullish(),
  /**
   * کد `CTA` (v1.49) — «برای مشاوره عدد ۷ را بفرستید».
   *
   * فقط رقم، و **همیشه لاتین ذخیره می‌شود**: کاربر ممکن است `۷` تایپ کند و
   * پاسخِ مخاطب هم `۷` یا `٧` یا `7` باشد؛ تطبیق باید یک شکلِ قانونی داشته
   * باشد نه سه تا. حداکثر چهار رقم چون مخاطب باید بتواند بدون اشتباه تایپش
   * کند.
   */
  ctaCode: z
    .string()
    .trim()
    .transform(toLatinDigits)
    .refine((v) => v === "" || /^\d{1,4}$/.test(v), { error: "کد باید ۱ تا ۴ رقم باشد" })
    // خالی باید `null` شود نه رشتهٔ تهی: ایندکس یکتای جزئی `cta_code is not
    // null` است، پس دو کمپینِ بی‌کد با `''` به هم برخورد می‌کردند
    .transform((v) => v || null)
    .nullish(),
  active: z.boolean().optional(),
}

// بازهٔ وارونه در پایگاه داده `CHECK` می‌خورد؛ اینجا گرفتنش پیام فارسی می‌دهد
// نه `500`. در `PATCH` این چک ناقص است (فقط وقتی هر دو سر در همان درخواست
// بیایند) پس مسیر با ردیف فعلی هم می‌سنجد.
const campaignRangeOrdered = (b: { startsAt?: string; endsAt?: string | null }) =>
  !b.startsAt || !b.endsAt || Date.parse(b.endsAt) >= Date.parse(b.startsAt)
const campaignRangeError = { path: ["endsAt"], error: "پایان کمپین نمی‌تواند پیش از شروع باشد" }

export const campaignCreateSchema = z.object(campaignFields).refine(campaignRangeOrdered, campaignRangeError)

export const campaignPatchSchema = z
  .object({
    ...campaignFields,
    name: campaignFields.name.optional(),
    channel: campaignFields.channel.optional(),
    startsAt: campaignFields.startsAt.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
  .refine(campaignRangeOrdered, campaignRangeError)

/**
 * ایمپورت دسته‌ای بانک مخاطبان از بیرون (`v1.54`).
 *
 * دیتابیس `production` شبکهٔ عمومی ندارد و مالک هم نخواست موقتاً روشنش کند، پس
 * ۶۳۹ هزار ردیف باید از روی `HTTPS` و از دلِ خودِ اپ رد شوند. این `schema`
 * همان **لایهٔ دومِ** قرارداد بانک مخاطبان است، این بار روی سیم:
 * `strict()` یعنی اگر روزی فرستنده‌ای `nationalCode` یا `cardNo` در بدنه
 * بگذارد درخواست `400` می‌گیرد، نه اینکه فیلد ناشناخته بی‌صدا دور ریخته شود.
 *
 * ⚠️ هفت ستون ممنوع (`NATIONAL_CODE`، `ACCOUNT_NUMBER`، `CARD_NO`،
 * `ID_NUMBER`، `FATHER_NAME`، `BIRTH_DATE`، `ADDRESS`) اینجا هم راه ندارند.
 * این قید بدون تصمیم صریح مالک تغییر نکند.
 */
const marketingContactImportRow = z
  .object({
    // `toMobile` چون `CHECK` جدول فقط `09xxxxxxxxx` را می‌پذیرد و ورودیِ
    // نانرمال به `500` می‌رسید نه `400`
    mobile: z
      .string()
      .transform((v) => toMobile(v))
      .refine((v): v is string => v !== null, { error: "شماره موبایل نامعتبر است" }),
    fullName: z.string().trim().max(120).nullable().optional(),
    gender: z.enum(["male", "female"], { error: "جنسیت نامعتبر است" }),
    ageBand: z.string().trim().min(1).max(32),
    zone: z.string().trim().min(1).max(120),
    // ⚠️ نام تمیز محله نیست، تکهٔ آدرس است (`v1.53`) — سقف طول سخاوتمند است
    region: z.string().trim().max(200).nullable().optional(),
  })
  .strict()

/** سقف دسته. بالاتر از این، بدنه بزرگ می‌شود و تراکنش طولانی */
export const MARKETING_CONTACT_IMPORT_MAX = 1000

export const marketingContactImportSchema = z.object({
  rows: z.array(marketingContactImportRow).min(1).max(MARKETING_CONTACT_IMPORT_MAX, {
    error: `هر درخواست حداکثر ${MARKETING_CONTACT_IMPORT_MAX} ردیف`,
  }),
})

/** تماس یادآوری نوبت فردا (۲۰۲۶-۰۹-۳۰): «زنگ زدیم» یا «جواب نداد» */
export const reminderCallSchema = z.object({
  result: z.enum(["reminded", "no_answer"], { error: "نتیجه تماس نامعتبر است" }),
})

/**
 * ویرایشِ یک ردیفِ صندوق (فقط مدیر): روزِ صندوق (۲۰۲۶-۱۰-۱۰) و از ۲۰۲۶-۱۰-۱۱ مبلغ،
 * روش، سررسید/شمارهٔ چک و توضیح. نوعِ ردیف (پرداخت/تخفیف/استرداد) عوض نمی‌شود.
 */
export const paymentDayPatchSchema = z
  .object({
    cashDay: isoDateOnly.optional(),
    amount: rial("مبلغ").refine((v) => v > 0, { error: "مبلغ باید بزرگ‌تر از صفر باشد" }).optional(),
    method: z.enum(paymentMethod.enumValues, { error: "روش پرداخت نامعتبر است" }).optional(),
    dueDate: isoDateOnly.nullable().optional(),
    reference: nonEmpty("شماره سند نمی‌تواند خالی باشد").nullable().optional(),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)

export const waitlistCreateSchema = z.object({
  patientId: z.uuid({ error: "بیمار نامعتبر است" }).optional(),
  name: nonEmpty("نام الزامی است"),
  phone: nonEmpty("شماره تماس الزامی است"),
  serviceId: z.uuid({ error: "خدمت نامعتبر است" }).optional(),
  providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }).optional(),
  note: nonEmpty("توضیح نمی‌تواند خالی باشد").optional(),
})

export const waitlistOfferSchema = z
  .object({
    providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }),
    startsAt: z.iso.datetime({ offset: true, error: "زمان شروع نامعتبر است" }),
    endsAt: z.iso.datetime({ offset: true, error: "زمان پایان نامعتبر است" }),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").optional(),
  })
  .refine((b) => new Date(b.endsAt) > new Date(b.startsAt), {
    path: ["endsAt"],
    error: "پایان باید بعد از شروع باشد",
  })

export const waitlistPatchSchema = z
  .object({
    status: z.enum(waitlistStatus.enumValues, { error: "وضعیت نامعتبر است" }).optional(),
    note: nonEmpty("توضیح نمی‌تواند خالی باشد").nullable().optional(),
    // وصل پرونده برای پذیرش → نوبت؛ بدون این فیلد منشی از UI گیر می‌کند
    patientId: z.uuid({ error: "بیمار نامعتبر است" }).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, atLeastOneField)
