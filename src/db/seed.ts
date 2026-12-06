// seed اولیه: تنانت پیش‌فرض + لاین‌های سرویس + کاربر ادمین
// اجرا: npm run db:seed (ایدمپوتنت — اجرای دوباره چیزی تکراری نمی‌سازد)
//
// روی production هم اجرا می‌شود، ولی فقط با مقادیر صریح: بدون این، هیچ راهی برای
// ساخت اولین کاربر و اولین ورود روی سرور تازه وجود نداشت. رمز پیش‌فرض هرگز به
// production نمی‌رسد؛ نبودِ متغیرها آنجا خطای روشن می‌دهد نه حساب با رمز حدس‌زدنی.
import { hash } from '@node-rs/argon2';
import { and, eq } from 'drizzle-orm';
import { normalizePhone } from '../lib/digits';

// اجرای محلیِ رو به production ممکن است متغیرها را از خود shell بگیرد، نه از فایل
try {
  process.loadEnvFile('.env');
} catch {
  console.log('فایل .env پیدا نشد — از متغیرهای محیطی خود سیستم استفاده می‌شود.');
}

const isProduction = process.env.NODE_ENV === 'production';
const MIN_PRODUCTION_PASSWORD = 12;

// ⚠️ این نام **کلید یکتاسازی** است، نه فقط برچسب: `main()` مستأجر را با همین
// رشته پیدا می‌کند. عوض‌کردنش بدون به‌روزرسانی ردیف دیتابیس یعنی `db:seed`
// مستأجر موجود را نمی‌بیند و یک مستأجر **دوم** می‌سازد.
const TENANT_NAME = process.env.SEED_TENANT_NAME ?? 'ساختمان ویشنو';

// نُه لاین قطعیِ `CONTRACTS §2` (`v1.5` فهرست، `v1.7` مالکیت، `v1.8` حروف).
// پیش‌تر اینجا پنج لاین `placeholder` بود (`P`,`N`,`H`,`T`,`M`) که مالک هرگز
// استفاده نکرد و هر `db:seed` دوباره می‌ساختشان (تصمیم مالک ۲۰۲۶-۰۸-۱۰: حذف).
// `ownsClients`: لیزر، فیشال، اسکالپ‌واسکراب (v1.7) + متخصص زنان G (clinic-phases 08 intent).
const SERVICE_LINES = [
  ['B', 'زیبایی پزشکی', false],
  ['F', 'فیشال', true],
  ['S', 'اسکالپ و اسکراب', true],
  ['L', 'لیزر', true],
  ['D', 'دندانپزشکی', false],
  ['J', 'جراحی', false],
  ['W', 'دستگاه لاغری', false],
  ['E', 'کارشناس لاغری', false],
  // G: intended ownsClients=true (clinic-phases 08). Prod flip is prepare-script only
  // until Owner yes — seed documents the end state for fresh installs.
  ['G', 'متخصص زنان', true],
] as const;

const ADMIN_PHONE = process.env.SEED_ADMIN_PHONE ?? '09120000000';
const ADMIN_NAME = process.env.SEED_ADMIN_NAME ?? 'مدیر سیستم';

/** رمز ادمین؛ در production اجباری و حداقل دوازده کاراکتر */
function adminPassword(): string {
  const fromEnv = process.env.SEED_ADMIN_PASSWORD;
  if (!isProduction) return fromEnv ?? 'admin1234';
  if (!fromEnv) {
    throw new Error(
      'در production باید SEED_ADMIN_PASSWORD و SEED_ADMIN_PHONE را صریح تنظیم کنید.',
    );
  }
  if (fromEnv.length < MIN_PRODUCTION_PASSWORD) {
    throw new Error(`رمز ادمین production باید حداقل ${MIN_PRODUCTION_PASSWORD} کاراکتر باشد.`);
  }
  if (!process.env.SEED_ADMIN_PHONE) {
    throw new Error('در production شماره ادمین باید صریح باشد (SEED_ADMIN_PHONE).');
  }
  return fromEnv;
}

async function main() {
  // قبل از هر نوشتنی اعتبارسنجی شود — نه بعد از ساخت تنانت
  const password = adminPassword();
  const { adminDb, schema } = await import('./index');
  const { tenants, serviceLines, users, customFieldDefs } = schema;
  const { ZONES, ZONE_FIELD_KEY, ZONE_FIELD_LABEL, VOLUME_FIELD_KEY, VOLUME_FIELD_LABEL } =
    await import('../lib/zones');

  let [tenant] = await adminDb.select().from(tenants).where(eq(tenants.name, TENANT_NAME));
  if (tenant) {
    console.log(`تنانت «${TENANT_NAME}» از قبل موجود بود، رد شد.`);
  } else {
    [tenant] = await adminDb.insert(tenants).values({ name: TENANT_NAME, config: {} }).returning();
    console.log(`تنانت «${TENANT_NAME}» ساخته شد.`);
  }

  let linesCreated = 0;
  for (const [code, name, ownsClients] of SERVICE_LINES) {
    const inserted = await adminDb
      .insert(serviceLines)
      .values({ tenantId: tenant.id, code, name, ownsClients })
      .onConflictDoNothing()
      .returning();
    if (inserted.length) linesCreated++;
  }
  console.log(`لاین‌های سرویس: ${linesCreated} ساخته شد، ${SERVICE_LINES.length - linesCreated} از قبل موجود بود.`);

  // فیلد «ناحیهٔ درمان» روی ثبت خدمت — نقشهٔ بدن در پروندهٔ بیمار از همین می‌خواند.
  // گزینه‌ها **همگام‌سازی** می‌شوند، نه فقط یک‌بار ساخته: فهرست نواحی از خودِ طرح
  // (`vishnu-figure.js`) می‌آید و مالکش طرح است نه مدیر. بدون همگام‌سازی، تغییر
  // نواحی در `zones.ts` باعث می‌شد ثبت جلسه با «گزینه معتبر نیست» رد شود.
  const zoneOptions = ZONES.map((z) => z.label);
  // قید تنانت اجباری است: `adminDb` از `RLS` رد می‌شود و `custom_field_defs`
  // یکتایی `(tenant_id, key)` ندارد، پس بدون این شرط `seed` یک تنانت می‌توانست
  // فیلد تنانت دیگری را بخواند و بازنویسی کند
  const [existingZone] = await adminDb
    .select({ id: customFieldDefs.id, options: customFieldDefs.options })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.tenantId, tenant.id), eq(customFieldDefs.key, ZONE_FIELD_KEY)));
  if (!existingZone) {
    await adminDb.insert(customFieldDefs).values({
      tenantId: tenant.id,
      entity: 'service_record',
      key: ZONE_FIELD_KEY,
      label: ZONE_FIELD_LABEL,
      fieldType: 'select',
      options: zoneOptions,
      required: false,
      active: true,
    });
    console.log(`فیلد «${ZONE_FIELD_LABEL}» ساخته شد.`);
  } else {
    // **اجتماع**، نه جایگزینی: نواحی طرح باید همیشه موجود باشند، ولی ناحیه‌ای که
    // مدیر خودش افزوده یا رکوردهای قدیمی به آن اشاره می‌کنند نباید پاک شود —
    // وگرنه ویرایش آن رکوردها با «گزینه معتبر نیست» رد می‌شد
    const previous = Array.isArray(existingZone.options) ? (existingZone.options as string[]) : [];
    const merged = [...zoneOptions, ...previous.filter((o) => !zoneOptions.includes(o))];
    if (JSON.stringify(previous) !== JSON.stringify(merged)) {
      await adminDb
        .update(customFieldDefs)
        .set({ options: merged, updatedAt: new Date() })
        .where(eq(customFieldDefs.id, existingZone.id));
      console.log(`گزینه‌های «${ZONE_FIELD_LABEL}» با نواحی طرح همگام شد.`);
    } else {
      console.log(`فیلد «${ZONE_FIELD_LABEL}» از قبل همگام بود، رد شد.`);
    }
  }

  // فیلد «حجم» — طرح `1e` در فرم «ثبت جلسه روی این ناحیه» کنار ماده و پزشک
  // می‌خواهدش. متن آزاد است چون واحدش با خدمت فرق می‌کند (واحد، سی‌سی، ویال).
  const [existingVolume] = await adminDb
    .select({ id: customFieldDefs.id })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.tenantId, tenant.id), eq(customFieldDefs.key, VOLUME_FIELD_KEY)));
  if (existingVolume) {
    console.log(`فیلد «${VOLUME_FIELD_LABEL}» از قبل موجود بود، رد شد.`);
  } else {
    await adminDb.insert(customFieldDefs).values({
      tenantId: tenant.id,
      entity: 'service_record',
      key: VOLUME_FIELD_KEY,
      label: VOLUME_FIELD_LABEL,
      fieldType: 'text',
      required: false,
      active: true,
    });
    console.log(`فیلد «${VOLUME_FIELD_LABEL}» ساخته شد.`);
  }

  const passwordHash = await hash(password);
  const insertedUser = await adminDb
    .insert(users)
    .values({
      tenantId: tenant.id,
      name: ADMIN_NAME,
      phone: normalizePhone(ADMIN_PHONE),
      passwordHash,
      role: 'management',
    })
    .onConflictDoNothing()
    .returning();
  // ایدمپوتنت است، پس اجرای دوباره رمز را عوض نمی‌کند — تغییر رمز کار UI است
  console.log(
    insertedUser.length
      ? `کاربر ادمین «${ADMIN_NAME}» با شماره ${ADMIN_PHONE} ساخته شد.`
      : 'کاربر ادمین از قبل موجود بود، رد شد (رمز دست‌نخورده ماند).',
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
