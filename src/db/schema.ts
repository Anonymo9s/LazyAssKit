import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  integer,
  jsonb,
  numeric,
  index,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// نقش runtime اپ — در migration دستی ساخته می‌شود
export const appRole = pgRole('lazyass_app').existing();

const tenantScope = sql`tenant_id = current_setting('app.tenant_id')::uuid`;

/** پالیسی RLS استاندارد برای جدول‌های tenant-scoped (فعال‌سازی RLS خودکار) */
const tenantPolicy = (name: string) =>
  pgPolicy(name, { for: 'all', to: appRole, using: tenantScope, withCheck: tenantScope });

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references((): typeof tenants.id => tenants.id);

export const userRole = pgEnum('user_role', ['management', 'secretary', 'line', 'sales']);
// `rent_plus_referral_pct` در ۲۰۲۶-۰۸-۱۷ اضافه شد (تصمیم مالک): یک قرارداد که هم
// اجاره دارد هم درصد، و درصدش **فقط** روی مراجع ارجاعیِ کلینیک می‌نشیند —
// مشتریِ خودِ لاین صددرصد پای ارائه‌دهنده می‌ماند. پیش از این باید دو قرارداد
// جدا ساخته می‌شد و «مشتری خودش» قاعدهٔ لاین بود نه قرارداد.
// LAZ-67: creatable types are `rent` | `sales_pct` | `profit_pct`.
// Legacy labels remain for historical rows / pre-migrate dumps; engine maps them.
export const contractRuleType = pgEnum('contract_rule_type', [
  'fixed_rent',
  'service_pct',
  'referral_pct',
  'profit_split_after_cost',
  'rent_plus_referral_pct',
  'rent',
  'sales_pct',
  'profit_pct',
]);
export const locationContext = pgEnum('location_context', ['in_office', 'hospital', 'visit']);
export const pricingModel = pgEnum('pricing_model', ['per_unit', 'per_area', 'per_session', 'fixed']);
export const recallState = pgEnum('recall_state', ['open', 'snoozed', 'booked', 'dismissed']);
export const recallPriority = pgEnum('recall_priority', ['normal', 'high', 'urgent']);
export const recallEventKind = pgEnum('recall_event_kind', [
  'call',
  'sms',
  'whatsapp',
  'result',
]);
export const recallContactOutcome = pgEnum('recall_contact_outcome', [
  'answered',
  'no_answer',
  'switched_off',
  'wrong_number',
  'callback',
  'booked',
  'dismissed',
]);
export const settlementStatus = pgEnum('settlement_status', ['draft', 'closed']);
/**
 * دو نوع پیگیریِ یک خدمت (تصمیم مالک ۲۰۲۶-۰۸-۱۴): `touch_up` نوبت **ترمیم** و
 * `repeat` نوبت **تزریق دوم**. هر خدمت می‌تواند یکی، هر دو، یا هیچ‌کدام را داشته
 * باشد؛ فاصله‌شان روی خودِ خدمت تنظیم می‌شود.
 */
// `rebook` (v1.32): نوبتِ ازدست‌رفته — لغو/غیبت خودکار یک پیگیری می‌سازد تا
// مراجعِ پریده بی‌صدا گم نشود؛ `service_record_id` این نوع همیشه خالی است.
export const recallKind = pgEnum('recall_kind', ['touch_up', 'repeat', 'rebook']);
// CONTRACT-REQUESTS #2 — تأیید مالک ۱۴۰۵/۰۵ (2026-08-08): پنج مقدار اول.
// دو مقدار آخر از تصمیم مالک ۲۰۲۶-۰۸-۱۰ («جریان امروز» و ویزیت زندهٔ طرح
// `4a`/`4b`) آمده‌اند و **ته فهرست** اضافه شده‌اند تا `ALTER TYPE ADD VALUE`
// ساده بماند: `arrived` یعنی مراجع رسیده و در صف است، `in_visit` یعنی
// پذیرش فرستادش داخل و پزشک مشغول اوست.
export const appointmentStatus = pgEnum('appointment_status', [
  'booked',
  'confirmed',
  'done',
  'no_show',
  'canceled',
  'arrived',
  'in_visit',
  /** Ops cleanup (LAZ-68 / 0078): stale never-closed — not no_show/canceled */
  'expired',
]);
/**
 * وضعیت تکمیل پرونده (LAZ-36): نوبت‌گیری با نام+تلفن پروندهٔ `partial` می‌سازد؛
 * ثبت خدمت/ویزیت تا `complete` قفل سخت است. ردیف‌های قدیمی پیش‌فرض `complete`اند.
 */
export const patientFileStatus = pgEnum('patient_file_status', ['partial', 'complete']);
/** روش دریافت وجه در صندوق (طرح `8b`) */
// `cheque` در ۲۰۲۶-۰۸-۱۷ اضافه شد (تصمیم مالک): بخشی نقد، بخشی چک، یک کارِ روزمره
// بود که تا آن روز جایی برای ثبت نداشت. `credit` همان «نسیه» است.
export const paymentMethod = pgEnum('payment_method', ['pos', 'cash', 'transfer', 'credit', 'cheque']);
/**
 * تخفیف مدیر هم ردیف همان دفتر است، فقط پول جابه‌جا نمی‌کند.
 * `refund` (v1.30): استرداد/اصلاحِ مدیر — دفتر append-only است و «اصلاح یعنی
 * ردیف تازه»، ولی تا این نوع نبود هیچ ردیفِ تازه‌ای نمی‌توانست پرداختِ
 * اشتباه‌تایپ‌شده را برگرداند. پول از صندوق خارج می‌شود، پس روش پرداخت دارد.
 */
export const paymentKind = pgEnum('payment_kind', ['payment', 'discount', 'refund']);
export const articleStatus = pgEnum('article_status', ['draft', 'scheduled', 'published']);
// `baryon` = دسترسی کامل داخلی برای دستیار حالت Baryon (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
// برخلاف دو scope دیگر، این یکی مسیرهای نشست‌محور را هم باز می‌کند و در سطح
// `management` عمل می‌کند — یعنی توکنش هم‌ارز رمز مدیر است.
/**
 * `sms_cron` (v1.41): تنها دامنه‌ای که برای **ماشین** ساخته شده، نه آدم.
 * عمداً از `baryon` جدا شد: آن یکی سطحِ کاملِ مدیریت دارد و یک توکنِ زمان‌بندِ
 * لو رفته نباید کلِ دفتر را باز کند.
 *
 * ⚠️ **از `v1.50` این دامنه دیگر هیچ پیامکی نمی‌فرستد و هیچ پیامکی صف
 * نمی‌کند** (تصمیم مالک ۲۰۲۶-۰۸-۲۵: «به هیچ عنوان هیچ جای سیستم به صورت
 * خودکار پیامک نده»). تنها مسیری که باز می‌کند `POST /sms/pull-replies` است.
 *
 * تفکیک عمدی است و نباید یکی شود: **کشیدنِ پاسخ، پیامک فرستادن نیست.** اگر
 * این هم بسته شود، ردیابی کد `CTA` کمپین می‌میرد چون پاسخ‌ها فقط وقتی دیده
 * می‌شوند که کسی صفحه را باز کند.
 */
export const apiTokenScope = pgEnum('api_token_scope', [
  'magazine',
  'reports_ro',
  'baryon',
  'sms_cron',
]);

// --- بازاریابی (تصمیم مالک ۲۰۲۶-۰۸-۱۴، طرح `2a`) ---
/** کانالی که سرنخ از آن آمده. `campaign_id` جداست چون یک کانال چند کمپین دارد */
export const leadSource = pgEnum('lead_source', [
  'instagram',
  'referral',
  'signage',
  'website',
  'walk_in',
  'phone',
  'other',
  /** پاسخِ پیامکی به کد `CTA` کمپین (v1.49) — عمداً ته فهرست، تا مهاجرت فقط
   * `ADD VALUE` ساده باشد و ترتیب مقادیر موجود دست نخورد */
  'sms',
]);
/**
 * قیف سرنخ. ترتیب همین فهرست **معنی‌دار** است: قیف تبدیل از بالا به پایین
 * همین است و گزارش‌ها روی همین ترتیب حساب می‌کنند.
 * `won` یعنی به بیمار تبدیل شد (`converted_patient_id` پر می‌شود).
 */
export const leadStatus = pgEnum('lead_status', [
  'new',
  'contacted',
  'consulted',
  'won',
  'lost',
]);
/** نوع تماسِ ثبت‌شده روی سرنخ — دفترِ پیگیری */
export const leadEventKind = pgEnum('lead_event_kind', [
  'call',
  'sms',
  'message',
  'visit',
  'note',
  'status',
]);
export const campaignChannel = pgEnum('campaign_channel', [
  'sms',
  'instagram',
  'signage',
  'google',
  'referral',
  'other',
]);
/** عکس قبل/بعد پرونده */
export const photoKind = pgEnum('photo_kind', ['before', 'after']);
/** صف انتظار نوبت (۲۰۲۶-۱۱-۱۴) */
export const waitlistStatus = pgEnum('waitlist_status', [
  'waiting',
  'offered',
  'accepted',
  'canceled',
]);
export const customFieldEntity = pgEnum('custom_field_entity', [
  'patient',
  'service_record',
  'appointment',
]);
export const customFieldType = pgEnum('custom_field_type', [
  'text',
  'number',
  'select',
  'multiselect',
  'date',
  'boolean',
]);

export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    name: text('name').notNull(),
    config: jsonb('config').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    pgPolicy('tenants_self_select', {
      for: 'select',
      to: appRole,
      using: sql`id = current_setting('app.tenant_id')::uuid`,
    }),
  ],
);

export const serviceLines = pgTable(
  'service_lines',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    // مالکیت مستقل مشتری (تصمیم مالک ۲۰۲۶-۰۸-۰۹): لیزر، فیشال، اسکالپ‌واسکراب؛
    // متخصص زنان (G) پس از clinic-phases 08 (prepare → Owner yes). مشتریِ چنین لاینی
    // وقتی خدمت **همان لاین** را می‌گیرد، معافیت طبق قرارداد/`owningLineIds` است.
    // مشتری بقیهٔ لاین‌ها مال کلینیک است.
    ownsClients: boolean('owns_clients').notNull().default(false),
    // لاین حذف نمی‌شود، بایگانی می‌شود: خدمت و بیمار و تسویه به همین ردیف ارجاع
    // دارند و `DELETE` روی هر ارجاع `409` می‌داد. بایگانی فقط از **فهرست‌های
    // انتخاب** بیرونش می‌برد؛ نامش در پرونده‌های قدیمی سر جایش می‌ماند.
    active: boolean('active').notNull().default(true),
    /**
     * پیگیری خودکار (ترمیم/تزریق دوم/نوبت ازدست‌رفته) برای خدمت‌های این لاین
     * ساخته شود یا نه (تصمیم مالک ۲۰۲۶-۰۹-۳۰): مراجع «متخصص زنان» در فهرست
     * پیگیری نمی‌آید.
     */
    recallsEnabled: boolean('recalls_enabled').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('service_lines_tenant_code').on(t.tenantId, t.code), tenantPolicy('service_lines_tenant')],
);

export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: userRole('role').notNull(),
    lineId: uuid('line_id').references(() => serviceLines.id),
    /**
     * حسابِ ورود ← ارائه‌دهندهٔ درمانی (v1.41). `users` «چه کسی وارد می‌شود» را
     * می‌گوید و `providers` «کارِ چه کسی در تسویه حساب می‌شود»؛ تا امروز هیچ
     * پلی بینشان نبود، پس نمی‌شد فهمید نوبتِ پیشِ رو مالِ همین کاربرِ واردشده
     * است یا همکارِ هم‌لاینش. خالی یعنی این حساب خودش درمان نمی‌کند (منشی،
     * فروش، مدیرِ غیربالینی).
     *
     * یکتا در هر مستأجر: یک ارائه‌دهنده بیش از یک حسابِ ورود ندارد. `NULL`
     * تکراری در `unique` پستگرس آزاد است، پس همهٔ حساب‌های بی‌ارائه‌دهنده کنار
     * هم می‌نشینند.
     */
    providerId: uuid('provider_id').references((): typeof providers.id => providers.id),
    // مالک سیستم: تنها کسی که کاربر می‌سازد و توکن API می‌دهد. «مدیر» عادی همهٔ
    // کار درمانی و مالی را می‌بیند ولی به این دو دست نمی‌زند (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
    isOwner: boolean('is_owner').notNull().default(false),
    /** تب‌هایی که مالک برای این کاربر پنهان کرده (۲۰۲۶-۰۹-۳۰) — فهرست `href`؛ فقط منو، نه مجوز */
    hiddenTabs: jsonb('hidden_tabs').notNull().default([]),    // حساب حذف نمی‌شود، غیرفعال می‌شود: `audit_logs.user_id` به همین ردیف اشاره
    // دارد و تاریخچهٔ حسابرسی نباید با رفتن یک کارمند پاک شود
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('users_tenant_phone').on(t.tenantId, t.phone),
    unique('users_tenant_provider').on(t.tenantId, t.providerId),
    tenantPolicy('users_tenant'),
  ],
);

export const providers = pgTable(
  'providers',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    lineId: uuid('line_id').references(() => serviceLines.id),
    type: text('type').notNull(),
    // حرف کد مشتری. مالکیت اولیهٔ مشتری به **شخص** می‌چسبد نه لاین (تصمیم مالک
    // ۲۰۲۶-۰۸-۰۹): «مشتری سری اول از طرف کی آمده». خالی یعنی این ارائه‌دهنده
    // مشتری اختصاصی نمی‌گیرد و مشتری‌هایش در استخر خود کلینیک (`C`) می‌نشینند.
    code: text('code'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('providers_tenant_code').on(t.tenantId, t.code), tenantPolicy('providers_tenant')],
);

/**
 * برنامهٔ شیفت هفتگی — «کدام پزشک کدام روز کدام شیفت سر کار است».
 * تصمیم مالک (۲۰۲۶-۰۸-۰۹): الگوی **تکرارشوندهٔ هفتگی** است نه تاریخ‌به‌تاریخ، و
 * **فقط راهنماست**: ثبت نوبت خارج از برنامه رد نمی‌شود (مثل ظرفیت شیفت، سقف نیست).
 * فقط ارائه‌دهنده‌های `type = 'پزشک'` در آن می‌آیند.
 */
export const shiftAssignments = pgTable(
  'shift_assignments',
  {
    id: id(),
    tenantId: tenantId(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    /** شمارهٔ `Date.getDay()` — یکشنبه صفر، جمعه پنج، شنبه شش */
    weekday: integer('weekday').notNull(),
    /** کلید شیفت در `tenants.config.shifts` — `morning` یا `evening` */
    shiftKey: text('shift_key').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // یک پزشک در یک روز و یک شیفت فقط یک ردیف دارد — درج دوباره باید بشکند
    unique('shift_assignments_unique').on(t.tenantId, t.providerId, t.weekday, t.shiftKey),
    tenantPolicy('shift_assignments_tenant'),
  ],
);

export const contracts = pgTable(
  'contracts',
  {
    id: id(),
    tenantId: tenantId(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    ruleType: contractRuleType('rule_type').notNull(),
    // درصد (۰..۱۰۰) برای sales/profit؛ مبلغ ریالی برای rent / fixed_rent.
    // ⚠️ درصد سهم **کلینیک** است، نه سهم ارائه‌دهنده.
    rate: numeric('rate', { precision: 16, scale: 4, mode: 'number' }).notNull(),
    /**
     * Legacy column — `rent_plus_referral_pct` used this; LAZ-67 stores rent in `rate`.
     * Kept nullable for historical dumps; new writes leave it null.
     */
    rentAmount: bigint('rent_amount', { mode: 'number' }),
    serviceCategory: text('service_category'),
    /**
     * Legacy category scope (LAZ-67). Kept for history/UI; settlement ignores
     * category after LAZ-84 — percent scope is `lineId` only.
     */
    categoryId: uuid('category_id').references(() => serviceCategories.id),
    /** Percent scope by service line (LAZ-84). Null = all lines (global). */
    lineId: uuid('line_id').references(() => serviceLines.id),
    locationContext: locationContext('location_context'),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('contracts_rent_amount_nonneg', sql`${t.rentAmount} IS NULL OR ${t.rentAmount} >= 0`),
    index('contracts_tenant_category_id').on(t.tenantId, t.categoryId),
    index('contracts_tenant_line_id').on(t.tenantId, t.lineId),
    tenantPolicy('contracts_tenant'),
  ],
);

export const patients = pgTable(
  'patients',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    // مالکیت اولیه: **شخصِ** معرف. خالی یعنی مشتری خودِ کلینیک (کد `C`).
    originProviderId: uuid('origin_provider_id').references(() => providers.id),
    // لاینِ همان شخص — از `origin_provider_id` مشتق می‌شود و برای دید نقش «لاین»
    // و کمیسیون بین-لاینی نگه داشته شده. خالی یعنی استخر مشترک کلینیک.
    originLineId: uuid('origin_line_id').references(() => serviceLines.id),
    name: text('name').notNull(),
    phone: text('phone'),
    /**
     * تاریخ تولد میلادی، بدون ساعت. سن از همین مشتق می‌شود و **ذخیره نمی‌شود** —
     * عددِ سن هر سال کهنه می‌شود، تاریخ تولد نه (طرح `1e` سن را نشان می‌دهد).
     */
    birthDate: date('birth_date'),
    /** `partial` = فقط نام+تلفن (نوبت‌گیری)؛ خدمت تا `complete` ثبت نمی‌شود */
    fileStatus: patientFileStatus('file_status').notNull().default('complete'),
    custom: jsonb('custom').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('patients_tenant_code').on(t.tenantId, t.code),
    // ورودِ گروهیِ سرنخ (`v1.24`) با همین می‌پرسد «کدام‌یک از این پانصد شماره
    // از قبل بیمار است؟» — بدون ایندکس، هر درخواست یک اسکن کامل بود
    index('patients_tenant_phone').on(t.tenantId, t.phone),
    index('patients_tenant_file_status').on(t.tenantId, t.fileStatus),
    tenantPolicy('patients_tenant'),
  ],
);

export const customFieldDefs = pgTable(
  'custom_field_defs',
  {
    id: id(),
    tenantId: tenantId(),
    entity: customFieldEntity('entity').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    fieldType: customFieldType('field_type').notNull(),
    options: jsonb('options'),
    required: boolean('required').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [tenantPolicy('custom_field_defs_tenant')],
);

/**
 * دسته‌های خدمت — از v2.08 تخت و وابسته به لاین (`line_id`).
 * `parent_id` فقط سازگاری با دادهٔ قدیمی (همیشه null پس از prepare)؛ API تو در تو نمی‌سازد.
 * متن تخت `service_catalog.category` همچنان نام دسته برای نمایش/تاریخچه است.
 */
export const serviceCategories = pgTable(
  'service_categories',
  {
    id: id(),
    tenantId: tenantId(),
    /** لاین مالک دسته — اجباری در API؛ nullable تا prepare اسکریپت پر کند */
    lineId: uuid('line_id').references(() => serviceLines.id),
    /** منسوخ — همیشه null پس از flat prepare */
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('service_categories_tenant_parent').on(t.tenantId, t.parentId),
    index('service_categories_tenant_sort').on(t.tenantId, t.parentId, t.sortOrder),
    index('service_categories_tenant_line').on(t.tenantId, t.lineId),
    index('service_categories_tenant_line_sort').on(t.tenantId, t.lineId, t.sortOrder),
    check('service_categories_name_length', sql`char_length(${t.name}) BETWEEN 1 AND 200`),
    tenantPolicy('service_categories_tenant'),
  ],
);

export const serviceCatalog = pgTable(
  'service_catalog',
  {
    id: id(),
    tenantId: tenantId(),
    lineId: uuid('line_id')
      .notNull()
      .references(() => serviceLines.id),
    name: text('name').notNull(),
    /** نام برگ دسته — منبع تطبیق قرارداد/تسویه؛ با `category_id` همگام می‌شود */
    category: text('category'),
    /** پیوند درخت دسته (v2.06)؛ خالی یعنی بدون دستهٔ ساخت‌یافته */
    categoryId: uuid('category_id').references(() => serviceCategories.id),
    pricingModel: pricingModel('pricing_model').notNull(),
    defaultPrice: bigint('default_price', { mode: 'number' }).notNull(),
    durationMin: integer('duration_min'),
    /**
     * دو سررسیدِ جدا برای هر خدمت (تصمیم مالک ۲۰۲۶-۰۸-۱۴). خالی یعنی این خدمت
     * آن نوبت را ندارد — صفر نیست، چون «نداریم» و «همان روز» یکی نیستند.
     * مثال بوتاکس: ترمیم ۱۰ روز، تزریق دوم ۱۸۰ روز.
     */
    touchUpDays: integer('touch_up_days'),
    /** جانشین `recall_interval_days` — همان مفهوم، با نامی که معنی‌اش را می‌گوید */
    repeatDays: integer('repeat_days'),
    // بازنشستگی خدمت — همان چیزی که کامنت `DELETE /services/[id]` پیش‌بینی کرده
    // بود: خدمتِ به‌کاررفته حذف‌شدنی نیست و نباید باشد، ولی باید بشود از
    // فهرست‌های انتخاب بیرونش برد بدون آنکه تاریخچه دروغ شود.
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // روزِ منفی یا صفر سررسید را به گذشته می‌برد و پیگیری همان لحظه سررسیدشده می‌شد
    check('service_catalog_touch_up_positive', sql`${t.touchUpDays} IS NULL OR ${t.touchUpDays} > 0`),
    check('service_catalog_repeat_positive', sql`${t.repeatDays} IS NULL OR ${t.repeatDays} > 0`),
    index('service_catalog_tenant_category_id').on(t.tenantId, t.categoryId),
    tenantPolicy('service_catalog_tenant'),
  ],
);

export const packages = pgTable(
  'packages',
  {
    id: id(),
    tenantId: tenantId(),
    // نام دوره (v1.16). دورهٔ چندخدمتی نام خودش را دارد («دورهٔ پوست»)؛ خالی
    // یعنی دورهٔ تک‌خدمتیِ قدیمی که نامش را از خودِ خدمت می‌گیرد.
    name: text('name'),
    // این دو ستون از v1.16 **منسوخ**اند و فقط برای دوره‌های فروخته‌شدهٔ قدیمی
    // مانده‌اند. منبع حقیقت `package_items` است.
    serviceId: uuid('service_id').references(() => serviceCatalog.id),
    sessionsTotal: integer('sessions_total'),
    price: bigint('price', { mode: 'number' }).notNull(),
    /**
     * ارائه‌دهندهٔ مسئولِ دوره (۲۰۲۶-۱۰-۱۱): پولِ دریافتیِ دوره در ماهِ دریافت با
     * قراردادِ همین شخص تسویه می‌شود. خالی یعنی پول دوره تماماً سهم کلینیک است.
     */
    providerId: uuid('provider_id').references(() => providers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [tenantPolicy('packages_tenant')],
);

/**
 * قلم‌های یک دوره (v1.16): «دورهٔ پوست» یعنی چند خدمت، هرکدام با تعداد جلسهٔ
 * خودش. قیمت روی خودِ دوره است، نه روی قلم — مبلغ هر جلسه از تقسیم قیمت کل بر
 * **جمع جلسه‌های همهٔ قلم‌ها** می‌آید، همان قاعده‌ای که از اول برای دورهٔ
 * تک‌خدمتی بود.
 */
export const packageItems = pgTable(
  'package_items',
  {
    id: id(),
    tenantId: tenantId(),
    packageId: uuid('package_id')
      .notNull()
      .references(() => packages.id),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => serviceCatalog.id),
    sessions: integer('sessions').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('package_items_unique').on(t.tenantId, t.packageId, t.serviceId),
    check('package_items_sessions_positive', sql`${t.sessions} > 0`),
    tenantPolicy('package_items_tenant'),
  ],
);

export const patientPackages = pgTable(
  'patient_packages',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    packageId: uuid('package_id')
      .notNull()
      .references(() => packages.id),
    sessionsUsed: integer('sessions_used').notNull().default(0),
    paidAmount: bigint('paid_amount', { mode: 'number' }).notNull().default(0),
    // snapshot هنگام فروش (تصمیم مالک 2026-08-09): مبلغ هر جلسه از همین دو ستون
    // حساب می‌شود، نه از `packages`. بدون آن‌ها تغییر قیمت کاتالوگ، دورهٔ نیمه‌مصرف را
    // عقب‌گرد قیمت‌گذاری می‌کرد و کاهش تعداد جلسات، جلسه‌های پرداخت‌شده را می‌بلعید.
    priceAtSale: bigint('price_at_sale', { mode: 'number' }).notNull(),
    sessionsAtSale: integer('sessions_at_sale').notNull(),
    /**
     * LAZ-67 / LAZ-69 — markdown at sale (rial). Default path: untyped price cut → shared.
     * Net `priceAtSale` = catalog − shared − clinic at sale time; installments use net.
     */
    discountShared: bigint('discount_shared', { mode: 'number' }).notNull().default(0),
    discountClinic: bigint('discount_clinic', { mode: 'number' }).notNull().default(0),
    /**
     * snapshot قلم‌های دوره هنگام فروش (v1.16): `[{serviceId, sessions}]`.
     * دورهٔ فروخته‌شده با ویرایش کاتالوگ تکان نمی‌خورد، دقیقاً مثل دو ستون بالا.
     * مصرفِ هر خدمت از شمردن `service_records` مشتق می‌شود، نه از شمارنده — پس
     * شمارنده و واقعیت هرگز از هم جدا نمی‌افتند.
     */
    itemsAtSale: jsonb('items_at_sale').notNull().default([]),
    /**
     * حفاظتِ تکرار فروش (فاز ۵) — همان الگوی `package_payments`: دوبار زدنِ
     * «فروش» یا تکرارِ شبکه دو دوره و دو بدهی می‌ساخت. هش شناسهٔ فروشنده را
     * هم در بر دارد چون این جدول `created_by` ندارد.
     */
    requestKey: uuid('request_key'),
    requestHash: text('request_hash'),
    /**
     * لغو دوره (فاز ۶). دورهٔ لغوشده جلسهٔ تازه و قسطِ تازه نمی‌گیرد و بدهی‌اش
     * صفر حساب می‌شود؛ جلسه‌های انجام‌شده و درآمدشان دست نمی‌خورند. پولِ
     * برگشتی یک ردیفِ `refund` در `package_payments` است، نه ویرایش ردیف قبلی.
     */
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    canceledBy: uuid('canceled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // فهرست دوره‌های یک بیمار هم در پرونده و هم در فرم ثبت خدمت خوانده می‌شود
  (t) => [
    index('patient_packages_tenant_patient').on(t.tenantId, t.patientId),
    uniqueIndex('patient_packages_tenant_request').on(t.tenantId, t.requestKey),
    check('patient_packages_request_pair', sql`(${t.requestKey} IS NULL) = (${t.requestHash} IS NULL)`),
    check('patient_packages_discount_shared_nonneg', sql`${t.discountShared} >= 0`),
    check('patient_packages_discount_clinic_nonneg', sql`${t.discountClinic} >= 0`),
    tenantPolicy('patient_packages_tenant'),
  ],
);

export const serviceRecords = pgTable(
  'service_records',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => serviceCatalog.id),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    lineId: uuid('line_id')
      .notNull()
      .references(() => serviceLines.id),
    // جلسه‌ای از یک دورهٔ پیش‌خرید‌شده. درآمد دوره جلسه‌به‌جلسه شناسایی می‌شود
    // (تصمیم مالک 2026-08-08)، پس هر جلسه رکورد خودش را دارد و سهم ارائه‌دهنده
    // در همان ماهی حساب می‌شود که کار کرده است.
    patientPackageId: uuid('patient_package_id').references((): typeof patientPackages.id => patientPackages.id),
    // خدمتی که حین همین ویزیت انجام شد (طرح `4a`). خالی یعنی رکورد از مسیر
    // معمولی ثبت خدمت آمده، نه از پنل پزشک.
    appointmentId: uuid('appointment_id').references((): typeof appointments.id => appointments.id),
    performedAt: timestamp('performed_at', { withTimezone: true }).notNull(),
    // محل انجام — نرخ درصدی برخی قراردادها (زنان) به محل وابسته است؛ null یعنی «بدون محل»
    locationContext: locationContext('location_context'),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** Total = discountShared + discountClinic (expand sync). Prefer the parts. */
    discount: bigint('discount', { mode: 'number' }).notNull().default(0),
    /** تخفیف مشترک — subtracted before percent base (LAZ-67) */
    discountShared: bigint('discount_shared', { mode: 'number' }).notNull().default(0),
    /** تخفیف کلینیک — subtracted from clinic share only (LAZ-67) */
    discountClinic: bigint('discount_clinic', { mode: 'number' }).notNull().default(0),
    paidAmount: bigint('paid_amount', { mode: 'number' }).notNull().default(0),
    paymentMethod: text('payment_method'),
    // تأیید پذیرش (v1.15): خدمتی که **پزشک** ثبت می‌کند تا تأیید منشی/مدیریت
    // خالی می‌ماند و نوبتش تسویه‌شدنی نیست. ثبت خودِ منشی همان لحظه تأیید است.
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by').references((): typeof users.id => users.id),
    // شرح ویزیت (v1.40): دفترِ **الحاقی** است نه یک متنِ ویرایش‌شدنی — پزشک و
    // منشی هر دو به همین رکورد اضافه می‌کنند و هیچ‌کدام متنِ آن یکی را پاک
    // نمی‌کند. سرور هر بار سربرگِ «نام · تاریخ» می‌زند؛ کلاینت متن خام می‌فرستد.
    note: text('note'),
    /**
     * LAZ-86: when `amount` is above the catalog price at save time, an
     * explanation is required. Both stay null when amount ≤ catalog.
     * `amount` itself is the entered figure; catalog snapshot is separate so
     * later catalog edits do not rewrite history.
     */
    overPriceExplanation: text('over_price_explanation'),
    overPriceCatalogAmount: bigint('over_price_catalog_amount', { mode: 'number' }),
    custom: jsonb('custom').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('service_records_discount_shared_nonneg', sql`${t.discountShared} >= 0`),
    check('service_records_discount_clinic_nonneg', sql`${t.discountClinic} >= 0`),
    check(
      'service_records_discount_parts_lte_amount',
      sql`${t.discountShared} + ${t.discountClinic} <= ${t.amount}`,
    ),
    // محاسبه تسویه دوره روی بزرگ‌ترین جدول — بدون این، هر GET یک seq scan بود
    index('service_records_tenant_performed').on(t.tenantId, t.performedAt),
    // شمارش «تأیید نشده» هر بار کل جدول را نمی‌خواند
    index('service_records_pending_confirm')
      .on(t.tenantId, t.performedAt)
      .where(sql`${t.confirmedAt} is null`),
    // «خدمت‌های این ویزیت» و بررسی `RI` هنگام حذف نوبت هم روی همین جدول‌اند (`0020`)
    index('service_records_tenant_appointment').on(t.tenantId, t.appointmentId),
    // Keeper / manager list of over-price rows by performed day
    index('service_records_over_price')
      .on(t.tenantId, t.performedAt)
      .where(sql`${t.overPriceExplanation} is not null`),
    tenantPolicy('service_records_tenant'),
  ],
);

export const consumableItems = pgTable(
  'consumable_items',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    /** واحد **مصرف** — همان چیزی که موجودی و نسخهٔ خدمت با آن حساب می‌شوند */
    unit: text('unit').notNull(),
    unitCost: bigint('unit_cost', { mode: 'number' }).notNull(),
    // نسبت بسته‌بندی (تصمیم مالک ۲۰۲۶-۰۸-۱۰، طرح `5a`): «۱ جعبه = ۲ ویال» با
    // `purchaseUnit = 'جعبه'` و `packRatio = 2` وقتی واحد مصرف ویال است.
    // خالی یعنی خرید و مصرف یک واحدند و نسبتی در کار نیست.
    purchaseUnit: text('purchase_unit'),
    packRatio: numeric('pack_ratio', { precision: 12, scale: 3, mode: 'number' }),
    /** موجودی **همیشه به واحد مصرف** ذخیره و نمایش داده می‌شود */
    stock: numeric('stock', { precision: 14, scale: 3, mode: 'number' }).notNull().default(0),
    /**
     * حداقل موجودی — زیر این عدد قلم «کسری» است. خالی یعنی آستانه‌ای تعریف
     * نشده و همان حدسِ قدیمی (یک بسته، یا پنج واحد) کار می‌کند؛ صفر یعنی
     * «فقط وقتی تمام شد» و با خالی یکی نیست.
     */
    minStock: numeric('min_stock', { precision: 14, scale: 3, mode: 'number' }),
    /** دستهٔ طرح `5a`: مواد / مصرفی / وسایل. «وسایل» موجودی ندارد، فقط محل دارد */
    category: text('category'),
    /** تگ محل برای دستهٔ «وسایل» (طرح می‌گفت «تگ اتاق» — اتاق حذف شده) */
    location: text('location'),
    /** Soft archive for items with recorded usage; null means active. */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // صفرِ نسبت بسته در تبدیل «واحد خرید به واحد مصرف» تقسیم بر صفر می‌دهد و
    // منفی موجودی را برعکس می‌کند (`0020`)
    check('consumable_items_pack_ratio_positive', sql`${t.packRatio} IS NULL OR ${t.packRatio} > 0`),
    // آستانهٔ منفی هر قلمی را برای همیشه «کافی» نشان می‌داد
    check('consumable_items_min_stock_non_negative', sql`${t.minStock} IS NULL OR ${t.minStock} >= 0`),
    tenantPolicy('consumable_items_tenant'),
  ],
);

/**
 * نسخهٔ مصرفی هر خدمت (طرح `5b`): «تزریق مزوفیلر = ۱ ویال بعلاوهٔ ۱ سرنگ بعلاوهٔ
 * ۱ جفت دستکش». مقدار **به واحد مصرف** است؛ ثبت جلسه همین‌ها را از موجودی کم
 * می‌کند و بسته دست‌نخورده می‌ماند.
 */
export const serviceRecipes = pgTable(
  'service_recipes',
  {
    id: id(),
    tenantId: tenantId(),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => serviceCatalog.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => consumableItems.id),
    qty: numeric('qty', { precision: 12, scale: 3, mode: 'number' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // یک قلم در نسخهٔ یک خدمت فقط یک ردیف دارد
    unique('service_recipes_unique').on(t.tenantId, t.serviceId, t.itemId),
    // ستون دوم و سوم `unique` مستقیم قابل استفاده نیستند؛ حذف یک قلم انبار
    // بدون این روی کل جدول `seq scan` می‌شد (`0020`)
    index('service_recipes_tenant_item').on(t.tenantId, t.itemId),
    tenantPolicy('service_recipes_tenant'),
  ],
);

export const consumableUsages = pgTable(
  'consumable_usages',
  {
    id: id(),
    tenantId: tenantId(),
    serviceRecordId: uuid('service_record_id')
      .notNull()
      .references(() => serviceRecords.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => consumableItems.id),
    qty: numeric('qty', { precision: 12, scale: 3, mode: 'number' }).notNull(),
    costAtUse: bigint('cost_at_use', { mode: 'number' }).notNull(),
    /** لاتی که از آن مصرف شد — خالی یعنی تخصیص خودکار FEFO */
    stockLotId: uuid('stock_lot_id').references((): typeof stockLots.id => stockLots.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // تاریخچهٔ انبارِ یک قلم مصرف را هم نشان می‌دهد (فاز ۵) — بدون ایندکس هر
    // بازکردنِ دیالوگ کل مصرف‌های مستأجر را می‌پیمود
    index('consumable_usages_tenant_item_created').on(t.tenantId, t.itemId, t.createdAt),
    index('consumable_usages_tenant_lot').on(t.tenantId, t.stockLotId),
    tenantPolicy('consumable_usages_tenant'),
  ],
);

/**
 * دفتر حرکت انبار (v1.33) — «کِی چقدر از کجا به چه قیمتی آمد». پیش از این ورودِ
 * کالا فقط یک `PATCH` روی عدد موجودی بود و نه تأمین‌کننده داشت نه قیمت خرید نه
 * تاریخ. مصرفِ خدمت این‌جا نمی‌آید — دفترش `consumable_usages` است.
 * فقط افزودنی، مثل `lead_events`: اصلاح یعنی ردیف تازه، نه ویرایش ردیف قبلی.
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    tenantId: tenantId(),
    // `cascade` (مهاجرت 0036): بدون آن هر قلمِ موجودی‌خورده برای همیشه
    // حذف‌ناشدنی می‌شد. دفتر همچنان افزودنی است — پاک‌سازی کار پستگرس است
    // نه برنامه، پس `GRANT` بدون `DELETE` می‌ماند.
    itemId: uuid('item_id')
      .notNull()
      .references(() => consumableItems.id, { onDelete: 'cascade' }),
    // متن با CHECK، نه enum: مقدار تازهٔ enum داخل CHECKِ همان تراکنش قابل
    // استفاده نیست (همان تله‌ای که `payments_method_matches_kind` دورش زد)
    kind: text('kind').notNull(),
    /** دلتای موجودی **به واحد مصرف** — ورود مثبت، اصلاحِ رو به پایین منفی */
    qty: numeric('qty', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    /** قیمت خرید هر واحد مصرف (ریال) — فقط هنگام ورود معنا دارد */
    unitPurchasePrice: bigint('unit_purchase_price', { mode: 'number' }),
    supplier: text('supplier'),
    /** بچ/لات ورود (۲۰۲۶-۱۱-۱۴) — روی ردیف دفتر برای نمایش */
    lotCode: text('lot_code'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // تاریخچهٔ یک قلم همیشه با «این قلم، تازه‌ترین اول» خوانده می‌شود
    index('stock_movements_tenant_item').on(t.tenantId, t.itemId),
    check('stock_movements_kind_valid', sql`${t.kind} IN ('intake', 'adjust', 'correction')`),
    // حرکتِ صفر یعنی هیچ اتفاقی — فقط نویزِ تاریخچه
    check('stock_movements_qty_nonzero', sql`${t.qty} <> 0`),
    tenantPolicy('stock_movements_tenant'),
  ],
);

/**
 * ماندهٔ هر لات مصرفی (۲۰۲۶-۱۱-۱۴). هر ورود با `lotCode`/`expiresAt` اختیاری
 * یک ردیف می‌سازد؛ مصرف خدمت از `qtyRemaining` کم می‌کند (FEFO اگر لات انتخاب نشود).
 */
export const stockLots = pgTable(
  'stock_lots',
  {
    id: id(),
    tenantId: tenantId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => consumableItems.id, { onDelete: 'cascade' }),
    lotCode: text('lot_code'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    qtyRemaining: numeric('qty_remaining', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    intakeMovementId: uuid('intake_movement_id').references(() => stockMovements.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('stock_lots_tenant_item_expiry').on(t.tenantId, t.itemId, t.expiresAt),
    check('stock_lots_qty_non_negative', sql`${t.qtyRemaining} >= 0`),
    tenantPolicy('stock_lots_tenant'),
  ],
);

export const recalls = pgTable(
  'recalls',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    serviceRecordId: uuid('service_record_id').references(() => serviceRecords.id),
    /** ترمیم یا تزریق دوم — یک خدمت می‌تواند هر دو را بسازد */
    kind: recallKind('kind').notNull().default('repeat'),
    dueDate: timestamp('due_date', { withTimezone: true }).notNull(),
    state: recallState('state').notNull().default('open'),
    priority: recallPriority('priority').notNull().default('normal'),
    assigneeId: uuid('assignee_id').references(() => users.id),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolution: text('resolution'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // دابل‌کلیک/retry ثبت خدمت نباید دو یادآوری برای یک رکورد بسازد.
    // از ۲۰۲۶-۰۸-۱۴ کلید `(record, kind)` است: یک خدمت **دو** پیگیری می‌سازد
    // (ترمیم و تزریق دوم)، ولی از هر نوع دقیقاً یکی.
    uniqueIndex('recalls_service_record_kind_unique')
      .on(t.serviceRecordId, t.kind)
      .where(sql`service_record_id is not null`),
    // «به‌ازای هر بیمار فقط یک `rebook`ِ باز» (v1.32) تا امروز فقط با قفلِ
    // برنامه‌ای (`lockAppointments`) نگه داشته می‌شد؛ ضمانتِ واقعی این ایندکس است.
    uniqueIndex('recalls_tenant_patient_rebook_unique')
      .on(t.tenantId, t.patientId)
      .where(sql`kind = 'rebook' and state in ('open', 'snoozed')`),
    // گزارش بیرونی `reports/recalls/summary` بازه سررسید را می‌خواند (فاز ۵)
    index('recalls_tenant_due').on(t.tenantId, t.dueDate),
    index('recalls_tenant_priority_due').on(t.tenantId, t.priority, t.dueDate),
    index('recalls_tenant_assignee_due').on(t.tenantId, t.assigneeId, t.dueDate),
    tenantPolicy('recalls_tenant'),
  ],
);

/** دفتر اقدام‌های پیگیری؛ فقط افزودنی است و وضعیت اصلی را نگه نمی‌دارد. */
export const recallEvents = pgTable(
  'recall_events',
  {
    id: id(),
    tenantId: tenantId(),
    recallId: uuid('recall_id')
      .notNull()
      .references(() => recalls.id, { onDelete: 'cascade' }),
    kind: recallEventKind('kind').notNull(),
    outcome: recallContactOutcome('outcome'),
    note: text('note'),
    nextContactAt: timestamp('next_contact_at', { withTimezone: true }),
    assigneeId: uuid('assignee_id').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('recall_events_tenant_recall_created').on(t.tenantId, t.recallId, t.createdAt),
    check(
      'recall_events_outcome_kind_valid',
      sql`${t.outcome} IS NULL OR (${t.kind} = 'call' AND ${t.outcome} IN ('answered', 'no_answer', 'switched_off', 'wrong_number', 'callback')) OR (${t.kind} = 'result' AND ${t.outcome} IN ('booked', 'dismissed'))`,
    ),
    check(
      'recall_events_callback_time_valid',
      sql`(${t.outcome} = 'callback' AND ${t.nextContactAt} IS NOT NULL) OR (${t.outcome} IS DISTINCT FROM 'callback' AND ${t.nextContactAt} IS NULL)`,
    ),
    tenantPolicy('recall_events_tenant'),
  ],
);

export const settlements = pgTable(
  'settlements',
  {
    id: id(),
    tenantId: tenantId(),
    // خالی یعنی سهمِ کلینیکِ دورهٔ بی‌درمانگر (v1.99). ردیفِ تسویه per-provider است و
    // بدون این، پولِ آن دوره هنگام بستن از صورت‌حساب می‌افتاد.
    providerId: uuid('provider_id').references(() => providers.id),
    period: text('period').notNull(), // YYYY-MM
    gross: bigint('gross', { mode: 'number' }).notNull().default(0),
    consumableCost: bigint('consumable_cost', { mode: 'number' }).notNull().default(0),
    clinicShare: bigint('clinic_share', { mode: 'number' }).notNull().default(0),
    providerShare: bigint('provider_share', { mode: 'number' }).notNull().default(0),
    referralCommission: bigint('referral_commission', { mode: 'number' }).notNull().default(0),
    status: settlementStatus('status').notNull().default('draft'),
    detail: jsonb('detail').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('settlements_tenant_provider_period').on(t.tenantId, t.providerId, t.period),
    // `UNIQUE` معمولی چند `NULL` را آزاد می‌گذارد؛ هر دوره فقط یک ردیفِ کلینیک
    uniqueIndex('settlements_tenant_clinic_period')
      .on(t.tenantId, t.period)
      .where(sql`${t.providerId} is null`),
    tenantPolicy('settlements_tenant'),
  ],
);

/**
 * تعدیل دستی تسویه (تصمیم مالک ۲۰۲۶-۰۸-۱۸). دفترِ **فقط افزودنی**؛ اصلاح یعنی
 * ردیف معکوس، نه ویرایش — وگرنه تاریخچهٔ چانه‌زنی با ارائه‌دهنده گم می‌شود.
 *
 * علامت از دید **ارائه‌دهنده** است: مثبت یعنی بستانکارِ او (کلینیک بیشتر
 * می‌پردازد یا کمتر می‌گیرد)، منفی یعنی بدهکارِ او.
 */
export const settlementAdjustments = pgTable(
  'settlement_adjustments',
  {
    id: id(),
    tenantId: tenantId(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    /** دورهٔ شمسی `YYYY-MM` — همان کلیدی که `settlements` استفاده می‌کند */
    period: text('period').notNull(),
    /** ریال، **می‌تواند منفی باشد** — برخلاف بقیهٔ ستون‌های پولی */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** بدون دلیل، ردیفِ پول شش ماه بعد قابل دفاع نیست */
    reason: text('reason').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('settlement_adjustments_tenant_period').on(t.tenantId, t.period),
    // صفر یعنی ردیفِ بی‌اثر با ظاهرِ موفقیت
    check('settlement_adjustments_amount_nonzero', sql`${t.amount} <> 0`),
    tenantPolicy('settlement_adjustments_tenant'),
  ],
);

/**
 * خدماتِ پیش از راه‌اندازی سامانه (شهریور ۱۴۰۵) — از اکسل‌های دستیِ کلینیک.
 *
 * **عمداً جدولِ جداست، نه `service_records`.** دو دلیل، هر دو الزام‌آور:
 * ۱. بیشتر این ردیف‌ها ارائه‌دهنده‌ای دارند که دیگر در کلینیک نیست (دکتر
 *    الف، دکتر ب، …) و مالک گفت برایشان رکورد ارائه‌دهنده ساخته
 *    نشود — ولی `service_records.provider_id` اجباری است.
 * ۲. حساب‌وکتابِ تا پایان مرداد ۱۴۰۵ دستی تسویه شده. اگر این ردیف‌ها در
 *    `service_records` بنشینند، موتور تسویه دوباره می‌شماردشان. جدول جدا یعنی
 *    موتور اصلاً نمی‌بیندشان — گاردی که هیچ فراموشیِ بعدی نمی‌شکندش.
 *
 * `service_id` عمداً خالی می‌ماند: مالک فهرست خدمات را بعداً می‌دهد و آن‌وقت
 * این ردیف‌ها به کاتالوگ وصل می‌شوند.
 */
export const pastServices = pgTable(
  'past_services',
  {
    id: id(),
    tenantId: tenantId(),
    // بیمار ممکن است پیدا نشود: ردیف‌های قدیمی گاهی شمارهٔ پرونده ندارند.
    // اسم خام همیشه می‌ماند تا ردیفِ بی‌بیمار هم قابل خواندن باشد.
    patientId: uuid('patient_id').references(() => patients.id),
    patientName: text('patient_name'),
    performedOn: date('performed_on').notNull(),
    /** متنِ خامِ اکسل — منبعِ حقیقت، حتی وقتی `providerId` پر است */
    providerName: text('provider_name').notNull(),
    /** فقط وقتی نامِ اکسل با ارائه‌دهندهٔ موجود خواند؛ **تسویه از این نمی‌خواند** */
    providerId: uuid('provider_id').references(() => providers.id),
    lineId: uuid('line_id').references(() => serviceLines.id),
    /** بعد از واردکردن فهرست خدمات پر می‌شود */
    serviceId: uuid('service_id').references(() => serviceCatalog.id),
    /** «مواد مصرفی» و «شرح» اکسل، به هم چسبیده */
    serviceText: text('service_text'),
    /** همه به **ریال**؛ ارقامِ تومانیِ دفتر ۱۴۰۴ هنگام ایمپورت ×۱۰ شده‌اند */
    amount: bigint('amount', { mode: 'number' }).notNull().default(0),
    discount: bigint('discount', { mode: 'number' }).notNull().default(0),
    paidAmount: bigint('paid_amount', { mode: 'number' }).notNull().default(0),
    paymentMethod: text('payment_method'),
    /** کدام فایل — مثل `1405-03` یا `ledger-1404` */
    source: text('source').notNull(),
    /** کلید ایدمپوتنسی داخل همان فایل (شیت:ردیف) */
    sourceKey: text('source_key').notNull(),
    custom: jsonb('custom').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('past_services_source_key').on(t.tenantId, t.source, t.sourceKey),
    index('past_services_tenant_performed').on(t.tenantId, t.performedOn),
    index('past_services_tenant_patient').on(t.tenantId, t.patientId),
    tenantPolicy('past_services_tenant'),
  ],
);

// جدول `rooms` حذف شد (تصمیم مالک ۲۰۲۶-۰۸-۰۹): دسته‌بندی کلینیک بر مبنای لاین
// است و هر ارائه‌دهنده فضای خودش را دارد، پس اتاق چیزی به تداخل نوبت اضافه نمی‌کرد.
// تداخل حالا فقط بر مبنای ارائه‌دهنده است.

export const appointments = pgTable(
  'appointments',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    // خالی یعنی نوبتِ «فقط توضیح» (۲۰۲۶-۱۰-۱۰): خدمت داخل اتاق ثبت می‌شود
    serviceId: uuid('service_id').references(() => serviceCatalog.id),
    /** توضیحِ منشی هنگام نوبت‌دادن — جای انتخاب خدمت (۲۰۲۶-۱۰-۱۰) */
    note: text('note'),
    /**
     * «مراجع خود لاین» (v2.06): نوبتِ تقویمی بدون خدمت، بدون چک‌این/چک‌اوت اجباری،
     * و بدون اثر حسابداری. جایگزینِ مسیرِ خودکارِ خدمتِ صفرریالیِ v1.82 برای نوبت‌های تازه.
     */
    ownLineClient: boolean('own_line_client').notNull().default(false),
    providerId: uuid('provider_id').references(() => providers.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: appointmentStatus('status').notNull().default('booked'),
    // ویزیت زنده (تصمیم مالک ۲۰۲۶-۰۸-۱۰): لحظهٔ «فرستادم داخل» و «پایان ویزیت».
    // خودِ وضعیت در `status` است؛ این دو فقط زمان را نگه می‌دارند تا صف پذیرش
    // بتواند «چند دقیقه داخل است» را نشان بدهد.
    /**
     * دلیل لغو یا غیبت (v1.17). چهار گزینهٔ ثابت طرح بعلاوهٔ متن آزاد برای «دیگر»؛
     * متن آزاد داخل همین ستون می‌نشیند تا گزارش لغوها یک ستون بیشتر نخواهد.
     */
    cancelReason: text('cancel_reason'),
    visitStartedAt: timestamp('visit_started_at', { withTimezone: true }),
    visitEndedAt: timestamp('visit_ended_at', { withTimezone: true }),
    // پیش‌پرداخت نوبت (تصمیم مالک ۲۰۲۶-۰۸-۰۹): اختیاری و پیش‌فرض صفر. فقط ثبت
    // می‌شود — به تسویه و درآمد وصل نیست و لغو نوبت عودتی نمی‌سازد.
    prepaidAmount: bigint('prepaid_amount', { mode: 'number' }).notNull().default(0),
    // ترجیح یادآوری؛ هنوز هیچ آداپتری نمی‌فرستد (آداپتر SMS ساخته نشده)
    remindSms: boolean('remind_sms').notNull().default(false),
    remindWhatsapp: boolean('remind_whatsapp').notNull().default(false),
    /**
     * خدمت‌های همراهِ همین نوبت (۲۰۲۶-۱۰-۰۱): مثل روزِ دورهٔ لاغری که ولکینو و
     * کویتیشن با هم انجام می‌شود. `service_id` خدمتِ اصلی می‌ماند؛ این‌ها فقط
     * در پنل ویزیت دکمهٔ «انجام شد»ِ خودشان را می‌گیرند.
     */
    extraServiceIds: uuid('extra_service_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /**
     * تماس یادآوریِ منشی برای نوبت فردا (۲۰۲۶-۰۹-۳۰): `reminded` یعنی زنگ زدیم و
     * یادآوری شد، `no_answer` یعنی جواب نداد و هنوز باز است. خالی یعنی زنگ نزده.
     */
    reminderCall: text('reminder_call'),
    reminderCallAt: timestamp('reminder_call_at', { withTimezone: true }),
    reminderCallBy: uuid('reminder_call_by').references(() => users.id),
    custom: jsonb('custom').notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // نمای روز/هفته و چک تداخل هر دو بازهٔ زمانی داخل یک مستأجر را می‌خوانند
    index('appointments_tenant_starts').on(t.tenantId, t.startsAt),
    check('appointments_note_length', sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    check(
      'appointments_reminder_call_valid',
      sql`${t.reminderCall} IS NULL OR ${t.reminderCall} IN ('reminded', 'no_answer')`,
    ),
    tenantPolicy('appointments_tenant'),
  ],
);

/** صف انتظار نوبت — پیشنهاد زمان و تبدیل به نوبت (۲۰۲۶-۱۱-۱۴) */
export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id').references(() => patients.id),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    serviceId: uuid('service_id').references(() => serviceCatalog.id),
    providerId: uuid('provider_id').references(() => providers.id),
    note: text('note'),
    status: waitlistStatus('status').notNull().default('waiting'),
    offeredStartsAt: timestamp('offered_starts_at', { withTimezone: true }),
    offeredEndsAt: timestamp('offered_ends_at', { withTimezone: true }),
    appointmentId: uuid('appointment_id').references(() => appointments.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('waitlist_tenant_status_created').on(t.tenantId, t.status, t.createdAt),
    index('waitlist_tenant_phone').on(t.tenantId, t.phone),
    check('waitlist_note_length', sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    tenantPolicy('waitlist_entries_tenant'),
  ],
);

/**
 * دفتر نقدی روزانه (طرح `8b`، تصمیم مالک ۲۰۲۶-۰۸-۱۰). عمداً از `settlements`
 * جداست: آن یکی تسویهٔ **ماهانهٔ ارائه‌دهنده** است، این یکی پول واقعیِ گرفته‌شده
 * از مراجع. «باقی‌مانده» ستون ندارد و همیشه **مشتق** می‌شود
 * (`مبلغ ویزیت − پیش‌پرداخت − جمع این ردیف‌ها`) تا دو منبع حقیقت نسازیم.
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    tenantId: tenantId(),
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => appointments.id),
    kind: paymentKind('kind').notNull().default('payment'),
    method: paymentMethod('method'),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** اگر کلید رسید روشن باشد و صندوق‌دار بخواهد، یک ردیف صف ساخته می‌شود */
    smsReceipt: boolean('sms_receipt').notNull().default(false),
    requestKey: uuid('request_key'),
    requestHash: text('request_hash'),
    /**
     * سررسید و شمارهٔ سند — فقط برای چک و نسیه معنی دارند (۲۰۲۶-۰۸-۱۷).
     * چکِ بی‌تاریخ عملاً پیگیری‌ناپذیر است، پس قیدِ `DB` سررسید را برای این دو
     * روش اجباری می‌کند و برای بقیه ممنوع — وگرنه «نقدیِ سررسیددار» ساخته
     * می‌شد که هیچ معنایی ندارد.
     */
    dueDate: date('due_date'),
    /** شمارهٔ چک یا هر ارجاع بیرونی؛ اختیاری چون نسیه شماره ندارد */
    reference: text('reference'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // صفحهٔ صندوق همیشه «پرداخت‌های این نوبت» را می‌خواند
    index('payments_tenant_appointment').on(t.tenantId, t.appointmentId),
    uniqueIndex('payments_tenant_request').on(t.tenantId, t.requestKey),
    check('payments_request_pair', sql`(${t.requestKey} IS NULL) = (${t.requestHash} IS NULL)`),
    // این دو قید در `0020` به `DB` آمدند تا فقط در `zod` نمانند: هر نویسندهٔ
    // دیگری (`seed`، `import-excel`، `adminDb`) هم زیرشان بماند
    check('payments_amount_positive', sql`${t.amount} > 0`),
    // پرداخت و استرداد هر دو پولِ واقعی جابه‌جا می‌کنند پس روش می‌خواهند؛ تخفیف نه.
    // عمداً «تخفیف = بدون روش» نوشته شده نه «پرداخت/استرداد = با روش»: نام‌بردن از
    // مقدارِ تازهٔ enum در همان تراکنشِ ADD VALUE در پستگرس ممنوع است و مهاجرت می‌شکست
    check('payments_method_matches_kind', sql`(${t.kind} = 'discount') = (${t.method} IS NULL)`),
    // سررسید فقط و حتماً برای چک و نسیه. مثل قید بالا در `DB` می‌نشیند نه فقط
    // در `zod`، تا `seed` و `import-excel` و `adminDb` هم زیرش بمانند.
    // ⚠️ عمداً در مهاجرتِ **جدا** از `ADD VALUE 'cheque'` نشست: پستگرس اجازه
    // نمی‌دهد مقدارِ تازهٔ enum در همان تراکنشِ افزودنش نام برده شود.
    check(
      'payments_due_date_matches_method',
      sql`(${t.method} in ('cheque', 'credit')) = (${t.dueDate} IS NOT NULL)`,
    ),
    tenantPolicy('payments_tenant'),
  ],
);

/**
 * دفتر دریافتیِ دوره (v1.30). پیش از این پولِ فروش/قسطِ دوره فقط یک عددِ
 * `paid_amount` روی `patient_packages` بود — نه تاریخ داشت، نه روش، نه ثبت‌کننده،
 * و در «دریافتی امروزِ» صندوق هم نمی‌نشست. از این نسخه هر دریافتی یک ردیفِ
 * همین‌جاست و `paid_amount` جمعِ کش‌شدهٔ همین ردیف‌ها به‌علاوهٔ دریافتی‌های
 * پیش از v1.30 است (که ردیف ندارند و مهاجرت برایشان ردیف جعل نمی‌کند).
 */
export const packagePayments = pgTable(
  'package_payments',
  {
    id: id(),
    tenantId: tenantId(),
    requestKey: uuid('request_key'),
    requestHash: text('request_hash'),
    patientPackageId: uuid('patient_package_id')
      .notNull()
      .references(() => patientPackages.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    method: paymentMethod('method').notNull(),
    /**
     * سررسید چک یا نسیه. خالی یعنی هنوز وارد تسویهٔ درمانگر نشده (برخلاف
     * `payments` که سررسید را اجباری می‌کند): فرمِ فعلی قسط سررسید نمی‌فرستد
     * و ردیف‌های قبلی هم ندارند. روش‌های نقدی سررسید نمی‌گیرند.
     */
    dueDate: date('due_date'),
    /** `refund` (فاز ۶) = پولِ برگشتی هنگام لغو دوره؛ مبلغ همچنان مثبت است */
    kind: text('kind').notNull().default('payment'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // پروندهٔ بیمار «قسط‌های این دوره» را می‌خواند
    index('package_payments_tenant_package').on(t.tenantId, t.patientPackageId),
    uniqueIndex('package_payments_tenant_request').on(t.tenantId, t.requestKey),
    check('package_payments_request_pair', sql`(${t.requestKey} IS NULL) = (${t.requestHash} IS NULL)`),
    // صندوق «دریافتی‌های دورهٔ امروز» را با بازهٔ زمانی می‌خواند
    index('package_payments_tenant_created').on(t.tenantId, t.createdAt),
    index('package_payments_tenant_due')
      .on(t.tenantId, t.dueDate)
      .where(sql`${t.dueDate} is not null`),
    check('package_payments_amount_positive', sql`${t.amount} > 0`),
    check('package_payments_kind_valid', sql`${t.kind} IN ('payment', 'refund')`),
    check(
      'package_payments_due_date_method',
      sql`${t.dueDate} IS NULL OR ${t.method} IN ('cheque', 'credit')`,
    ),
    tenantPolicy('package_payments_tenant'),
  ],
);

/**
 * بستنِ صندوقِ روز (۲۰۲۶-۱۰-۰۵). تا روزِ کاریِ قبلی بسته نشده، صفحهٔ صندوق
 * روزِ تازه را باز نمی‌کند و منشی دیگر روی روزِ بسته پول ثبت نمی‌کند — فقط
 * مدیر (واریزیِ جامانده)، مگر پنجرهٔ ۷روزهٔ میز (ص0). بازکردن = soft
 * (`reopened_at`) نه حذف سخت؛ حسابرسی who/when/why.
 */
export const cashDayCloses = pgTable(
  'cash_day_closes',
  {
    id: id(),
    tenantId: tenantId(),
    /** روزِ تهران */
    day: date('day').notNull(),
    closedBy: uuid('closed_by').references(() => users.id),
    createdAt: createdAt(),
    /** ص0: بازکردن نرم — خالی یعنی روز هنوز بسته است */
    reopenedAt: timestamp('reopened_at', { withTimezone: true }),
    reopenedBy: uuid('reopened_by').references(() => users.id),
    reopenReason: text('reopen_reason'),
    /**
     * ص4 reconcile (additive). Null on legacy closes / when cashDailyClose OFF.
     * POS expected = system pos+cash; transfer expected = system transfer.
     * Variance = entered − expected (uncapped). Unassigned excluded from compares.
     */
    posExpected: bigint('pos_expected', { mode: 'number' }),
    posEntered: bigint('pos_entered', { mode: 'number' }),
    posVariance: bigint('pos_variance', { mode: 'number' }),
    transferExpected: bigint('transfer_expected', { mode: 'number' }),
    transferEntered: bigint('transfer_entered', { mode: 'number' }),
    transferVariance: bigint('transfer_variance', { mode: 'number' }),
    unassignedAmount: bigint('unassigned_amount', { mode: 'number' }),
    varianceReason: text('variance_reason'),
  },
  (t) => [
    uniqueIndex('cash_day_closes_tenant_day').on(t.tenantId, t.day),
    tenantPolicy('cash_day_closes_tenant'),
  ],
).enableRLS();

/**
 * Shared till ledger (ص1). After cutover, day received / method totals read
 * only active rows here — not bare prepaid or service_records.paid_amount.
 */
export const cashLedgerSource = pgEnum('cash_ledger_source', [
  'payments',
  'package_payments',
  'prepaid',
  'service_record',
  'manual',
  'wallet_topup',
  'wallet_refund',
]);

/** Patient clinic wallet (T-21). Balance = SUM(signed amount); no branch column. */
export const patientWalletKind = pgEnum('patient_wallet_kind', [
  'topup',
  'apply',
  'refund',
  'forfeit',
  'adjust',
  'transfer_in',
  'transfer_out',
]);

export const cashLedgerEntries = pgTable(
  'cash_ledger_entries',
  {
    id: id(),
    tenantId: tenantId(),
    /** Tehran business day for the till */
    businessDay: date('business_day').notNull(),
    kind: paymentKind('kind').notNull().default('payment'),
    method: paymentMethod('method'),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    appointmentId: uuid('appointment_id').references(() => appointments.id),
    patientPackageId: uuid('patient_package_id').references(() => patientPackages.id),
    serviceRecordId: uuid('service_record_id').references(() => serviceRecords.id),
    source: cashLedgerSource('source').notNull(),
    sourceId: uuid('source_id'),
    requestKey: uuid('request_key'),
    requestHash: text('request_hash'),
    backfillKey: text('backfill_key'),
    dueDate: date('due_date'),
    reference: text('reference'),
    note: text('note'),
    /**
     * ص5: posted onto a still-closed cash day without soft reopen.
     * Close reconcile snapshots stay immutable; next close may summarize these.
     */
    lateEntry: boolean('late_entry').notNull().default(false),
    lateReason: text('late_reason'),
    /** Soft supersede — null means active till-counting row */
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('cash_ledger_tenant_day').on(t.tenantId, t.businessDay),
    index('cash_ledger_tenant_appointment').on(t.tenantId, t.appointmentId),
    uniqueIndex('cash_ledger_tenant_request').on(t.tenantId, t.requestKey),
    uniqueIndex('cash_ledger_tenant_backfill').on(t.tenantId, t.backfillKey),
    // One active till row per origin source link
    uniqueIndex('cash_ledger_tenant_source_active')
      .on(t.tenantId, t.source, t.sourceId)
      .where(sql`${t.voidedAt} is null and ${t.sourceId} is not null`),
    check('cash_ledger_amount_positive', sql`${t.amount} > 0`),
    check(
      'cash_ledger_method_matches_kind',
      sql`(${t.kind} = 'discount') = (${t.method} IS NULL)`,
    ),
    check(
      'cash_ledger_request_pair',
      sql`(${t.requestKey} IS NULL) = (${t.requestHash} IS NULL)`,
    ),
    check(
      'cash_ledger_due_date_matches_method',
      sql`(${t.method} in ('cheque', 'credit')) = (${t.dueDate} IS NOT NULL)`,
    ),
    tenantPolicy('cash_ledger_entries_tenant'),
  ],
).enableRLS();

/**
 * Append-only patient wallet ledger (T-21 phase 1). Flag `walletEnabledAt` gates
 * app writes; DB still forbids amount/kind mutation. Narrow UPDATE allowed only
 * to clear appointment_id earmark on cancel.
 */
export const patientWalletEntries = pgTable(
  'patient_wallet_entries',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    kind: patientWalletKind('kind').notNull(),
    /** Signed rials: credits >, debits <; adjust either non-zero */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    appointmentId: uuid('appointment_id').references(() => appointments.id),
    visitId: uuid('visit_id').references(() => appointments.id),
    reason: text('reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    idempotencyKey: uuid('idempotency_key').notNull(),
  },
  (t) => [
    index('patient_wallet_tenant_patient').on(t.tenantId, t.patientId),
    index('patient_wallet_tenant_appointment').on(t.tenantId, t.appointmentId),
    uniqueIndex('patient_wallet_tenant_idempotency').on(t.tenantId, t.idempotencyKey),
    check(
      'patient_wallet_amount_sign',
      sql`(
        (${t.kind} in ('topup', 'transfer_in') and ${t.amount} > 0) or
        (${t.kind} in ('apply', 'refund', 'forfeit', 'transfer_out') and ${t.amount} < 0) or
        (${t.kind} = 'adjust' and ${t.amount} <> 0)
      )`,
    ),
    tenantPolicy('patient_wallet_entries_tenant'),
  ],
).enableRLS();

/** چه نوع پیامکی — قالب متن و مرجعش را همین تعیین می‌کند */
export const smsKind = pgEnum('sms_kind', [
  'appointment_reminder',
  'payment_receipt',
  'manual',
  /** پیگیری (v1.43) — «وقت ترمیم/تزریق دومت رسید» */
  'recall',
  /** ارسال کمپین (v1.49) — تنها نوعی که `campaign_id` دارد */
  'campaign',
  /** نظرسنجی پایان جلسه (۲۰۲۶-۱۱-۱۴) */
  'survey',
  /** پیشنهاد نوبت از صف انتظار (۲۰۲۶-۱۱-۱۴) */
  'waitlist_offer',
  /** لغو نوبت (Phase C) — حداکثر یک ردیف per نوبت */
  'appointment_cancelled',
  /** جابه‌جایی نوبت (Phase C) — چند ردیف مجاز؛ یکتایی per نوبت+متن اسلات */
  'appointment_rescheduled',
  /** تأیید ثبت نوبت (Brief B) — حداکثر یک ردیف per نوبت؛ فقط روی POST create */
  'booking_confirmation',
]);
/**
 * `sending` (v1.49) وضعیتِ **ادعاشده** است، نه وضعیتِ نهایی.
 *
 * تا پیش از کمپین، «ارسال صف» را فقط منشی یا زمان‌بند می‌زد و برخوردشان نهایتاً
 * یک یادآوریِ تکراری برای چند بیمار می‌شد. کنسول کمپین همان مسیر را در حلقه
 * می‌زند در حالی که زمان‌بندِ ساعتی هم ممکن است شلیک کند — و آن‌جا برخورد یعنی
 * پیامک تکراری به صدها غریبه، با پول و آبرو. ردیف پیش از رفتن به سرویس‌دهنده
 * با `FOR UPDATE SKIP LOCKED` ادعا می‌شود.
 */
export const smsStatus = pgEnum('sms_status', ['queued', 'sent', 'failed', 'sending']);

/**
 * صفِ پیامک (v1.31). ارسال **همیشه** از این صف می‌گذرد، هرگز مستقیم از مسیر
 * درخواست: بدون کلیدِ سرویس، ردیف‌ها `queued` می‌مانند و منشی همان فهرست را
 * دستی می‌فرستد؛ با کلید، «ارسال صف» همه را از آداپتر رد می‌کند. متن هنگام
 * صف‌شدن رندر و ذخیره می‌شود تا «چه چیزی فرستاده شد» همیشه معلوم باشد.
 */
export const smsOutbox = pgTable(
  'sms_outbox',
  {
    id: id(),
    tenantId: tenantId(),
    kind: smsKind('kind').notNull(),
    toPhone: text('to_phone').notNull(),
    body: text('body').notNull(),
    /** یادآوری به نوبت می‌چسبد تا دوباره صف نشود (ایندکس یکتای پایین) */
    appointmentId: uuid('appointment_id').references(() => appointments.id),
    /** پیشنهاد صف انتظار (۲۰۲۶-۱۱-۱۴) */
    waitlistId: uuid('waitlist_id').references(() => waitlistEntries.id, { onDelete: 'set null' }),
    /**
     * پیگیری (v1.43) — همان نقشِ `appointment_id` برای پیامکِ پیگیری.
     *
     * `onDelete: 'set null'` عمدی است: حذف رکورد خدمت پیگیری‌هایش را هم پاک
     * می‌کند (`DELETE /service-records/:id`)، و بدون این، آن مسیر روی `FK`
     * می‌شکست. ردیفِ صف باید بماند — پیامک واقعاً رفته و سندش نباید برود.
     */
    recallId: uuid('recall_id').references(() => recalls.id, { onDelete: 'set null' }),
    /** ارسال کمپین (v1.49) — تنها نوعی که این ستون را پر می‌کند */
    campaignId: uuid('campaign_id').references(() => campaigns.id),
    /**
     * خطی که پیام واقعاً از آن رفت — **عکسِ لحظهٔ صف‌شدن**، هم‌فلسفه با `body`.
     * خالی یعنی خطِ پیش‌فرضِ محیط (`SMS_SENDER`)، پس هر ردیفِ پیش از `v1.49`
     * دست‌نخورده معنی می‌دهد. مالک بعداً نقشِ خط‌ها را عوض کند، سابقه دروغ نشود.
     */
    lineNumber: text('line_number'),
    status: smsStatus('status').notNull().default('queued'),
    /** شناسهٔ پیام نزد سرویس‌دهنده — برای پیگیری تحویل */
    providerMessageId: text('provider_message_id'),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // «صف‌کردن دوباره» نباید برای یک نوبت دو یادآوری بسازد. فقط یادآوری —
    // رسیدِ پرداخت به همان نوبت می‌چسبد و یک نوبت چند پرداخت/رسید دارد
    uniqueIndex('sms_outbox_appointment_kind_unique')
      .on(t.appointmentId, t.kind)
      .where(sql`appointment_id is not null and kind = 'appointment_reminder'`),
    // لغو: حداکثر یک ردیف appointment_cancelled per نوبت (Phase C)
    uniqueIndex('sms_outbox_appointment_cancelled_unique')
      .on(t.appointmentId)
      .where(sql`appointment_id is not null and kind = 'appointment_cancelled'`),
    // جابه‌جایی: چند اسلات مجاز؛ همان اسلات (متن رندرشده) دوباره صف نمی‌شود
    uniqueIndex('sms_outbox_appointment_rescheduled_slot_unique')
      .on(t.appointmentId, t.body)
      .where(sql`appointment_id is not null and kind = 'appointment_rescheduled'`),
    // تأیید ثبت: حداکثر یک ردیف booking_confirmation per نوبت
    uniqueIndex('sms_outbox_booking_confirmation_unique')
      .on(t.appointmentId)
      .where(sql`appointment_id is not null and kind = 'booking_confirmation'`),
    // همان قاعده برای پیگیری: صف‌کردن دوباره باید بی‌اثر باشد تا وظیفهٔ روزانه
    // را بشود هر چند بار اجرا کرد. هر پیگیری دقیقاً یک پیامک می‌گیرد.
    uniqueIndex('sms_outbox_recall_unique')
      .on(t.recallId)
      .where(sql`recall_id is not null`),
    uniqueIndex('sms_outbox_waitlist_unique')
      .on(t.waitlistId)
      .where(sql`waitlist_id is not null`),
    // فهرست صف همیشه «در انتظارها به ترتیب زمان» را می‌خواند
    index('sms_outbox_tenant_status').on(t.tenantId, t.status, t.createdAt),
    /**
     * یک ایندکس، سه خواسته (v1.49):
     *
     * ۱. **ضدتکرار per-کمپین، نه سراسری.** یک شماره برای هر کمپین یک ردیف
     *    دارد، پس همان خانم هم پیامِ «لاغری» می‌گیرد هم «بوتاکس» — ولی هرگز
     *    «لاغری» را دو بار.
     * ۲. **دوبار کلیک بی‌اثر.** «صف‌کردن ۱۰۰۰ تای بعدی» یک
     *    `INSERT … SELECT … ON CONFLICT DO NOTHING` است.
     * ۳. **ادامه از سرِ جای قبل.** «کجا مانده بودیم» هیچ‌جا ذخیره نمی‌شود؛
     *    **مشتق** می‌شود از «اعضای بخش که برای این کمپین ردیف ندارند»، پس
     *    نمی‌تواند با واقعیت واگرا شود.
     *
     * ردیفِ `failed` هم جا را می‌گیرد و این عمدی است: تلاش خودکارِ دوبارهٔ
     * پانصد شکست روی خط تبلیغاتی خطرش از چند مخاطبِ ازدست‌رفته بیشتر است.
     */
    uniqueIndex('sms_outbox_campaign_phone_unique')
      .on(t.tenantId, t.campaignId, t.toPhone)
      .where(sql`campaign_id is not null`),
    tenantPolicy('sms_outbox_tenant'),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid('user_id').references(() => users.id),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    diff: jsonb('diff'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [tenantPolicy('audit_logs_tenant')],
);

export const articles = pgTable(
  'articles',
  {
    id: id(),
    tenantId: tenantId(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    bodyMd: text('body_md').notNull(),
    excerpt: text('excerpt'),
    serviceLineId: uuid('service_line_id').references(() => serviceLines.id),
    status: articleStatus('status').notNull().default('draft'),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    seo: jsonb('seo').notNull().default({}),
    // bigint نه int4: مسیر رویداد فقط افزاینده است و سرریز int4 مقاله را برای همیشه
    // خطاده می‌کرد (هیچ مسیری برای صفر کردن شمارنده وجود ندارد)
    views: bigint('views', { mode: 'number' }).notNull().default(0),
    ctaClicks: bigint('cta_clicks', { mode: 'number' }).notNull().default(0),
    // مجموع ثانیه‌های مطالعه — `avg_read_seconds` قرارداد از تقسیم این بر `views` می‌آید
    // (تصمیم مالک 2026-08-08: شمارنده تجمیعی، نه جدول رویداد بازدید)
    readSecondsTotal: bigint('read_seconds_total', { mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('articles_tenant_slug').on(t.tenantId, t.slug), tenantPolicy('articles_tenant')],
);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    scope: apiTokenScope('scope').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // جستجوی توکن قبل از دانستن مستأجر انجام می‌شود، پس ایندکس عمداً tenant-محور نیست.
  // یکتایی هم لازم است: دو مستأجر نباید یک هش مشترک داشته باشند.
  (t) => [uniqueIndex('api_tokens_token_hash').on(t.tokenHash), tenantPolicy('api_tokens_tenant')],
);

/** Isolated relay state; never references patients, appointments or clinical data. */
export const telegramPairings = pgTable('telegram_pairings', {
  id: id(), tenantId: tenantId(), tokenId: uuid('token_id').notNull().references(() => apiTokens.id),
  approvedBy: uuid('approved_by').notNull().references(() => users.id),
  senderId: text('sender_id').notNull(), chatId: text('chat_id').notNull(),
  challengeHash: text('challenge_hash'), challengeExpiresAt: timestamp('challenge_expires_at', { withTimezone: true }).notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }), revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /**
   * گروهِ گزارش (تصمیم مالک ۲۰۲۶-۱۰-۰۵): تنها مقصدی که دادهٔ بیمار و نام افراد
   * می‌پذیرد. فقط با فرمانِ `/link` از خودِ فرستندهٔ جفت‌شده داخل همان گروه ثبت می‌شود.
   */
  reportChatId: text('report_chat_id'),
  createdAt: createdAt(),
}, (t) => [index('telegram_pairings_tenant_token').on(t.tenantId, t.tokenId),
  uniqueIndex('telegram_pairings_live_token').on(t.tenantId, t.tokenId).where(sql`revoked_at is null`),
  tenantPolicy('telegram_pairings_tenant')]).enableRLS();

export const telegramMessages = pgTable('telegram_messages', {
  id: id(), tenantId: tenantId(), tokenId: uuid('token_id').notNull().references(() => apiTokens.id),
  pairingId: uuid('pairing_id').notNull().references(() => telegramPairings.id),
  updateId: text('update_id').notNull(), sourceId: text('source_id').notNull(),
  textCipher: text('text_cipher').notNull(), occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), createdAt: createdAt(),
}, (t) => [unique('telegram_messages_tenant_update').on(t.tenantId, t.updateId),
  index('telegram_messages_tenant_expiry').on(t.tenantId, t.expiresAt), tenantPolicy('telegram_messages_tenant')]).enableRLS();

export const mcpEventSubscriptions = pgTable('mcp_event_subscriptions', {
  id: text('id').primaryKey(), tenantId: tenantId(), tokenId: uuid('token_id').notNull().references(() => apiTokens.id),
  pairingId: uuid('pairing_id').notNull().references(() => telegramPairings.id),
  callbackUrl: text('callback_url').notNull(), secretCipher: text('secret_cipher').notNull(),
  previousSecretCipher: text('previous_secret_cipher'), rotationUntil: timestamp('rotation_until', { withTimezone: true }),
  verifiedUntil: timestamp('verified_until', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), active: boolean('active').notNull().default(true),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('mcp_event_subscriptions_tenant_token').on(t.tenantId, t.tokenId), tenantPolicy('mcp_event_subscriptions_tenant')]).enableRLS();

export const telegramDeliveries = pgTable('telegram_deliveries', {
  id: id(), tenantId: tenantId(), tokenId: uuid('token_id').notNull().references(() => apiTokens.id),
  pairingId: uuid('pairing_id').notNull().references(() => telegramPairings.id),
  messageId: uuid('message_id').notNull().references(() => telegramMessages.id),
  subscriptionId: text('subscription_id').references(() => mcpEventSubscriptions.id),
  kind: text('kind').notNull(), idempotencyKey: text('idempotency_key').notNull(), payloadHash: text('payload_hash').notNull(),
  payloadCipher: text('payload_cipher').notNull(), status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0), nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }), lastReason: text('last_reason'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [unique('telegram_deliveries_idempotency').on(t.tenantId, t.tokenId, t.kind, t.idempotencyKey),
  uniqueIndex('telegram_deliveries_one_reply').on(t.tenantId, t.messageId).where(sql`kind = 'reply'`),
  index('telegram_deliveries_due').on(t.tenantId, t.status, t.nextAttemptAt),
  check('telegram_delivery_kind', sql`${t.kind} in ('event','reply')`),
  check('telegram_delivery_status', sql`${t.status} in ('pending','sending','delivered','failed','cancelled','ambiguous')`),
  tenantPolicy('telegram_deliveries_tenant')]).enableRLS();

/**
 * کمپین بازاریابی. `cost` ریالِ کامل است (مثل بقیهٔ پول‌های سیستم) و مبنای
 * `CAC` و `ROI` می‌شود؛ بدون هزینه، «کمپین موفق» ادعای بی‌عدد است.
 */
export const campaigns = pgTable(
  'campaigns',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    channel: campaignChannel('channel').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** خالی یعنی هنوز باز است */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    cost: bigint('cost', { mode: 'number' }).notNull().default(0),
    /** شمار مخاطبِ هدف (پیامک ارسال‌شده، ریچ اینستاگرام…) — مخرجِ نرخ پاسخ */
    audienceSize: integer('audience_size'),
    note: text('note'),
    /**
     * کد `CTA` کمپین (v1.49) — «برای مشاوره عدد ۷ را بفرستید».
     *
     * **همیشه با رقم لاتین ذخیره می‌شود** (`toLatinDigits` سرِ نوشتن): پاسخِ
     * کاربر ممکن است `۷` یا `٧` یا `7` باشد و تطبیق باید یک شکلِ قانونی داشته
     * باشد، نه سه تا.
     */
    ctaCode: text('cta_code'),
    /**
     * آخرین صافیِ مخاطب که اپراتور استفاده کرده — فقط برای اینکه «ادامه بده»
     * یک کلیک باشد. **مبنای درستی نیست**؛ ضدتکرار از ایندکس یکتای
     * `sms_outbox` می‌آید، پس عوض‌کردن صافی وسط کمپین چیزی را نمی‌شکند.
     */
    audience: jsonb('audience'),
    /**
     * آخرین تحلیل Keeper برای این کمپین (v2.03). ارسال پیامک نیست؛ فقط متن
     * ذخیره‌شده از کارِ `sms_analysis_complete` با ردیف حسابرسی.
     */
    keeperAnalysis: text('keeper_analysis'),
    keeperAnalyzedAt: timestamp('keeper_analyzed_at', { withTimezone: true }),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('campaigns_tenant_name').on(t.tenantId, t.name),
    index('campaigns_tenant_starts').on(t.tenantId, t.startsAt),
    // دو کمپینِ **فعال** نباید یک کد را ادعا کنند، وگرنه پاسخِ «۷» معلوم نیست
    // مالِ کدام است. کمپینِ بسته کدش را آزاد می‌کند.
    uniqueIndex('campaigns_tenant_cta_active')
      .on(t.tenantId, t.ctaCode)
      .where(sql`cta_code is not null and active`),
    check('campaigns_cost_not_negative', sql`${t.cost} >= 0`),
    // بازهٔ وارونه، هر گزارشِ بازه‌ای را بی‌صدا خالی می‌کرد
    check('campaigns_range_ordered', sql`${t.endsAt} IS NULL OR ${t.endsAt} >= ${t.startsAt}`),
    tenantPolicy('campaigns_tenant'),
  ],
);

/** وضعیت کار تحلیل کمپین برای Vishnu Keeper (MCP claim/complete) */
export const smsAnalysisJobStatus = pgEnum('sms_analysis_job_status', [
  'pending',
  'claimed',
  'completed',
  'failed',
]);

/**
 * صف تحلیل کمپین — دکمهٔ UI کار `pending` می‌سازد؛ Keeper با MCP claim/complete
 * می‌کند. یک کارِ باز (`pending`|`claimed`) per کمپین؛ claim منقضی به pending برمی‌گردد.
 */
export const smsAnalysisJobs = pgTable(
  'sms_analysis_jobs',
  {
    id: id(),
    tenantId: tenantId(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id),
    status: smsAnalysisJobStatus('status').notNull().default('pending'),
    prompt: text('prompt').notNull(),
    analysisText: text('analysis_text'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    claimedByTokenId: uuid('claimed_by_token_id').references(() => apiTokens.id),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdByUid: uuid('created_by_uid').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('sms_analysis_jobs_open_campaign')
      .on(t.tenantId, t.campaignId)
      .where(sql`status in ('pending', 'claimed')`),
    index('sms_analysis_jobs_tenant_status').on(t.tenantId, t.status, t.createdAt),
    tenantPolicy('sms_analysis_jobs_tenant'),
  ],
).enableRLS();

/** وضعیت ارسال تدریجی کمپین پس از یک تأیید انسانی (Phase 2) */
export const smsCampaignDispatchStatus = pgEnum('sms_campaign_dispatch_status', [
  'pending',
  'running',
  'completed',
  'cancelled',
  'failed',
]);

/**
 * اجرای ارسال تدریجی کمپین — یک تأیید انسانی، سپس تیک‌های paced.
 * سقف محصولی نیست؛ `chunk_size` / `per_minute` فقط آهنگ‌اند.
 */
export const smsCampaignDispatchRuns = pgTable(
  'sms_campaign_dispatch_runs',
  {
    id: id(),
    tenantId: tenantId(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id),
    status: smsCampaignDispatchStatus('status').notNull().default('pending'),
    queueFingerprint: text('queue_fingerprint').notNull(),
    total: integer('total').notNull(),
    sent: integer('sent').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    chunkSize: integer('chunk_size').notNull(),
    perMinute: integer('per_minute').notNull(),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true }),
    sentInWindow: integer('sent_in_window').notNull().default(0),
    dryRun: boolean('dry_run').notNull().default(false),
    approvedBy: uuid('approved_by').references(() => users.id),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('sms_campaign_dispatch_runs_tenant_campaign').on(t.tenantId, t.campaignId, t.createdAt),
    index('sms_campaign_dispatch_runs_tenant_status').on(t.tenantId, t.status),
    check('sms_campaign_dispatch_runs_counts', sql`${t.total} >= 0 and ${t.sent} >= 0 and ${t.failed} >= 0`),
    check('sms_campaign_dispatch_runs_pace', sql`${t.chunkSize} >= 1 and ${t.perMinute} >= 1`),
    tenantPolicy('sms_campaign_dispatch_runs_tenant'),
  ],
).enableRLS();

/** منبع مخاطب ذخیره‌شده در بخش‌های بازاریابی (Phase 3+) */
export const marketingSegmentSource = pgEnum('marketing_segment_source', ['bank', 'patients']);

/**
 * بخش ذخیره‌شدهٔ مخاطب — صافی jsonb نسخه دارد؛ صف از اسنپ‌شات کمپین می‌خواند.
 */
export const marketingSegments = pgTable(
  'marketing_segments',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    source: marketingSegmentSource('source').notNull().default('bank'),
    /** صافی‌ها؛ شکل وابسته به source (bank = audienceSchema، patients = patientAudienceSchema) */
    filters: jsonb('filters').notNull().default({}),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('marketing_segments_tenant_name').on(t.tenantId, t.name),
    index('marketing_segments_tenant_source').on(t.tenantId, t.source),
    check('marketing_segments_name_length', sql`char_length(${t.name}) BETWEEN 1 AND 120`),
    tenantPolicy('marketing_segments_tenant'),
  ],
).enableRLS();

/**
 * لیست سیاه / انصراف پیامک تبلیغاتی (Phase 5) — حذف سخت از هر بخش.
 * شماره همیشه `09xxxxxxxxx`.
 */
export const smsMarketingSuppressions = pgTable(
  'sms_marketing_suppressions',
  {
    id: id(),
    tenantId: tenantId(),
    phone: text('phone').notNull(),
    reason: text('reason'),
    /** مثلاً manual | inbound_stop | import */
    source: text('source').notNull().default('manual'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('sms_marketing_suppressions_tenant_phone').on(t.tenantId, t.phone),
    check('sms_marketing_suppressions_phone_shape', sql`${t.phone} ~ '^09[0-9]{9}$'`),
    tenantPolicy('sms_marketing_suppressions_tenant'),
  ],
).enableRLS();

/**
 * سرنخ — کسی که **هنوز بیمار نیست**. عمداً جدا از `patients` است تا پروندهٔ
 * پزشکی با فهرست تماس قاطی نشود و کددهی بیمار شلوغ نشود (تصمیم مالک ۲۰۲۶-۰۸-۱۴).
 * هنگام تبدیل، `converted_patient_id` پر می‌شود و همان یک ستون کل انتساب درآمد
 * به کمپین را ممکن می‌کند.
 */
export const leads = pgTable(
  'leads',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    phone: text('phone'),
    source: leadSource('source').notNull().default('other'),
    campaignId: uuid('campaign_id').references(() => campaigns.id),
    /** خدمتی که سرنخ دربارهٔ آن پرسیده — مبنای «کدام خدمت بیشتر سرنخ می‌گیرد» */
    serviceId: uuid('service_id').references(() => serviceCatalog.id),
    lineId: uuid('line_id').references(() => serviceLines.id),
    status: leadStatus('status').notNull().default('new'),
    /** کارشناس فروشِ مسئول؛ خالی یعنی هنوز به کسی نرسیده */
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    nextFollowUpAt: timestamp('next_follow_up_at', { withTimezone: true }),
    note: text('note'),
    /**
     * سپرده‌شده به پذیرش. پیش‌فرض `false` یعنی **مالِ فروش است**: هر شمارهٔ
     * کمپین خودکار روی میز منشی نمی‌رود، فروش خودش زنگ می‌زند. با تیکِ صریح
     * در «فهرست تماس» به صفِ «تماس‌های در انتظار»ِ منشی می‌رود
     * (تصمیم مالک ۲۰۲۶-۰۸-۱۶). معرفیِ نقشِ `line` از اول `true` می‌آید چون
     * کلِ معنایش همین سپردن است.
     */
    forReception: boolean('for_reception').notNull().default(false),
    lostReason: text('lost_reason'),
    convertedPatientId: uuid('converted_patient_id').references(() => patients.id),
    convertedAt: timestamp('converted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('leads_tenant_created').on(t.tenantId, t.createdAt),
    index('leads_tenant_status').on(t.tenantId, t.status),
    // ورودِ گروهی (`v1.24`) پانصد شماره را یک‌جا با `in (...)` می‌سنجد تا
    // شماره‌ای که سرنخِ باز دارد دوباره درج نشود؛ بدون ایندکس هر درخواست یک
    // اسکن کامل بود
    index('leads_tenant_phone').on(t.tenantId, t.phone),
    // از `v1.24` کلِ داشبورد بازاریابی روی `converted_at` فیلتر می‌شود، نه
    // `created_at`؛ بدون این، `leads_tenant_created` دیگر هیچ‌کدامشان را نمی‌گیرد
    index('leads_tenant_converted').on(t.tenantId, t.convertedAt),
    // صفحهٔ «امروز باید زنگ بزنی» روی همین می‌نشیند
    index('leads_tenant_follow_up').on(t.tenantId, t.nextFollowUpAt),
    // یک بیمار دو بار «تبدیل‌شده» شمرده نشود، وگرنه نرخ تبدیل تورم می‌گیرد
    uniqueIndex('leads_converted_patient_unique')
      .on(t.convertedPatientId)
      .where(sql`converted_patient_id is not null`),
    // «تبدیل‌شده» بدون بیمار و بیمارِ وصل‌شده بدون وضعیت `won`، هر دو آمار را دروغ می‌کنند
    check(
      'leads_won_has_patient',
      sql`(${t.status} = 'won') = (${t.convertedPatientId} IS NOT NULL)`,
    ),
    check(
      'leads_converted_at_matches',
      sql`(${t.convertedPatientId} IS NULL) = (${t.convertedAt} IS NULL)`,
    ),
    tenantPolicy('leads_tenant'),
  ],
);

/** دفترِ تماس سرنخ — «چه کسی کِی چه کرد». فقط افزودنی، ویرایش و حذف ندارد */
export const leadEvents = pgTable(
  'lead_events',
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    kind: leadEventKind('kind').notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('lead_events_tenant_lead').on(t.tenantId, t.leadId),
    tenantPolicy('lead_events_tenant'),
  ],
);

/**
 * بانک مخاطبان کمپین (v1.49) — فهرست هدفِ پیامک تبلیغاتی، از
 * فایل‌های منطقه‌ای وارد می‌شود.
 *
 * **این جدول عمداً ستون `custom jsonb` ندارد**، برخلاف هر موجودیت
 * ادمین‌پذیر دیگری در این `schema`. فایل مبدأ ستون‌های `NATIONAL_CODE` و
 * `ACCOUNT_NUMBER` و `CARD_NO` و `ID_NUMBER` و `FATHER_NAME` و `BIRTH_DATE`
 * و `ADDRESS` دارد — دادهٔ مشتریانِ بانک. یک ستونِ همه‌کاره دقیقاً جایی است که
 * روزی کسی «فعلاً همین را در `JSON` بریز» می‌کند. نبودش، آخرین لایهٔ دفاع
 * است: هر کس بخواهد آن‌ها را نگه دارد باید مهاجرت بنویسد، و مهاجرت دیده
 * می‌شود. کلینیک هیچ استفاده‌ای از شمارهٔ کارت ندارد و نگه‌داشتنش فقط ضررِ یک
 * نشتِ احتمالی را چند برابر می‌کند.
 *
 * `gender` و `ageBand` و `zone` از **مسیر پوشه** می‌آیند، نه از ردیف.
 */
export const marketingContacts = pgTable(
  'marketing_contacts',
  {
    id: id(),
    tenantId: tenantId(),
    /** همیشه `09xxxxxxxxx` — خروجی `toMobile`، و `CHECK` پایین تضمینش می‌کند */
    mobile: text('mobile').notNull(),
    /** فقط نامِ کوچک (اولین واژهٔ `FULL_NAME`)؛ نام کامل دور ریخته می‌شود */
    /**
     * نام و نام خانوادگی (`v1.52`، تصمیم مالک ۲۰۲۶-۰۸-۲۵). تا پیش از این فقط
     * اولین واژه نگه داشته می‌شد؛ مالک برای شخصی‌سازی پیامک نام کامل خواست.
     */
    fullName: text('full_name'),
    gender: text('gender').notNull(),
    ageBand: text('age_band').notNull(),
    zone: text('zone').notNull(),
    /**
     * ناحیه — ستون `REGION` مبدأ. مالک در ۲۰۲۶-۰۸-۲۵ اول حذفش را خواست و
     * همان روز برگرداندنش را (`v1.53`). ⚠️ محتوایش **نام تمیز محله نیست**،
     * تکه‌ای از آدرس است (`/نمونه/کوچه`)، پس هر مصرف‌کننده‌ای باید
     * انتظار متن آشفته داشته باشد.
     */
    region: text('region'),
    /** ناحیه/محلهٔ درون منطقه — خوراک `hover` روی کارت منطقه */
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // هم ضدتکرارِ بانک است، هم ایمپورتِ دوباره را بی‌ضرر می‌کند
    unique('marketing_contacts_tenant_mobile').on(t.tenantId, t.mobile),
    /**
     * ایندکسِ **انتخابِ دسته**. `mobile` عمداً کلیدِ آخر است: پرس‌وجوی «هزار
     * تای بعدی که هنوز پیام نگرفته‌اند» بخش را با `ORDER BY mobile` مستقیم از
     * روی ایندکس راه می‌رود و برای هر ردیف یک پروب به
     * `sms_outbox_campaign_phone_unique` می‌زند — بدون `seq scan` و بدون
     * `OFFSET`.
     */
    index('marketing_contacts_segment').on(t.tenantId, t.gender, t.ageBand, t.zone, t.mobile),
    // شمارشِ منطقه/ناحیه برای شبکهٔ انتخاب و پاپ‌آورِ `hover`
    index('marketing_contacts_zone_region').on(t.tenantId, t.zone, t.region),
    // `CHECK` قرارداد نرمال‌سازیِ ایمپورت را قابل‌راستی‌آزمایی می‌کند، نه فقط
    // ادعای کد. تلفن ثابت اینجا بی‌مصرف است و باید همان سرِ در رد شود.
    check('marketing_contacts_mobile_shape', sql`${t.mobile} ~ '^09[0-9]{9}$'`),
    check('marketing_contacts_gender', sql`${t.gender} in ('male', 'female')`),
    tenantPolicy('marketing_contacts_tenant'),
  ],
);

/**
 * پیام‌های دریافتی از `SMS.ir` (v1.49) — خوراک ردیابی کد `CTA`.
 *
 * ⚠️ **`receiveReturnId` سرویس‌دهنده همیشه صفر است** (روی حساب واقعی سنجیده
 * شد: صد ردیف، همه صفر). پس شناسهٔ پیام به‌درد کلید یکتا نمی‌خورد — با آن
 * فقط **یک** پیام در کل عمر سیستم ذخیره می‌شد و بقیه بی‌صدا
 * `ON CONFLICT DO NOTHING` می‌خوردند. کلید، `dedupKey` است: چکیدهٔ
 * شماره بعلاوهٔ زمان بعلاوهٔ متن.
 *
 * مسیرِ `GET /v1/receive/archive` **مصرف‌کننده نیست** (بایگانی است، نه صف
 * خوانده‌نشده‌ها)، پس کشیدنِ دوباره بی‌ضرر است.
 */
export const smsInbound = pgTable(
  'sms_inbound',
  {
    id: id(),
    tenantId: tenantId(),
    /** خطی که پیام رویش آمد — پاسخ‌ها عملاً روی خط خدماتی می‌نشینند */
    lineNumber: text('line_number'),
    fromPhone: text('from_phone').notNull(),
    /** متنِ خام، دست‌نخورده — تطبیق روی نسخهٔ نرمال‌شده انجام می‌شود، نه اینجا */
    body: text('body').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    /** `sha256` از شماره و زمان و متن — تنها چیزی که این سرویس‌دهنده یکتا می‌کند */
    dedupKey: text('dedup_key').notNull(),
    /** خالی یعنی هنوز به کمپینی نخورده؛ تطبیقِ دوباره فقط همین‌ها را می‌بیند */
    matchedCampaignId: uuid('matched_campaign_id').references(() => campaigns.id),
    /** وقتی اپراتور «ساخت سرنخ» زد */
    leadId: uuid('lead_id').references((): typeof leads.id => leads.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('sms_inbound_tenant_dedup').on(t.tenantId, t.dedupKey),
    index('sms_inbound_tenant_received').on(t.tenantId, t.receivedAt),
    index('sms_inbound_tenant_campaign').on(t.tenantId, t.matchedCampaignId),
    tenantPolicy('sms_inbound_tenant'),
  ],
);

/**
 * عکس قبل/بعد پرونده. **خودِ فایل در پایگاه داده نیست** — زیر `data/photos/`
 * می‌نشیند که هم در `.gitignore` است و در فایل نادیده‌گیری استقرار، و فقط از مسیر
 * `API` با چک نقش سرو می‌شود. اینجا فقط ابرداده است.
 * `storage_key` مسیر نسبی است، نه مطلق: جابه‌جایی پوشه نباید ردیف‌ها را بشکند.
 */
export const patientPhotos = pgTable(
  'patient_photos',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    /** خدمتِ مربوط، اگر عکس هنگام یک جلسه گرفته شده */
    serviceRecordId: uuid('service_record_id').references(() => serviceRecords.id),
    /** نوبت/ویزیت مربوط (۲۰۲۶-۱۱-۱۴) */
    appointmentId: uuid('appointment_id').references(() => appointments.id),
    /** ناحیهٔ نقشهٔ `1e` (`پیشانی`…) — خالی یعنی عکس کلی */
    zone: text('zone'),
    kind: photoKind('kind').notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('patient_photos_tenant_patient').on(t.tenantId, t.patientId),
    index('patient_photos_tenant_appointment').on(t.tenantId, t.appointmentId),
    // دو ردیف نباید به یک فایل اشاره کنند، وگرنه حذفِ یکی فایلِ آن یکی را می‌برد
    uniqueIndex('patient_photos_storage_key').on(t.storageKey),
    check('patient_photos_size_positive', sql`${t.byteSize} > 0`),
    tenantPolicy('patient_photos_tenant'),
  ],
);

/** نظرسنجی پایان‌جلسه — لینک توکن‌دار عمومی */
export const visitReviews = pgTable(
  'visit_reviews',
  {
    id: id(),
    tenantId: tenantId(),
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => appointments.id),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    /** توکن عمومی بدون پیش‌بینی — مسیر `/survey/[token]` */
    token: text('token').notNull(),
    rating: integer('rating'),
    comment: text('comment'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('visit_reviews_token').on(t.token),
    uniqueIndex('visit_reviews_appointment').on(t.appointmentId),
    index('visit_reviews_tenant_created').on(t.tenantId, t.createdAt),
    check('visit_reviews_rating_range', sql`${t.rating} IS NULL OR (${t.rating} BETWEEN 1 AND 5)`),
    check(
      'visit_reviews_comment_length',
      sql`${t.comment} IS NULL OR char_length(${t.comment}) <= 1000`,
    ),
    tenantPolicy('visit_reviews_tenant'),
  ],
).enableRLS();

