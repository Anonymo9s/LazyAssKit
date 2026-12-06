// اشتراک‌های بازاریابی — فهرست نقش، چکِ `FK`، ستون‌های فهرست سرنخ.
//
// چرا اینجا و نه داخل `route.ts`: فایل مسیر `app router` فقط اجازهٔ صادرکردن
// خودِ هندلرها و چند تنظیم مشخص را دارد؛ هر صادرکردن دیگری در `build` خطای
// نوع می‌دهد. پس هرچه بین دو مسیر مشترک است اینجا می‌نشیند.
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { toLatinDigits, toMobile } from "@/lib/digits"
import { ownerScope } from "@/lib/scope"
import type { SessionPayload } from "@/lib/session"
import type { leadCreateSchema } from "@/lib/schemas"

type LeadCreateInput = import("zod").infer<typeof leadCreateSchema>

const leads = schema.leads
const patients = schema.patients
const campaigns = schema.campaigns
const services = schema.serviceCatalog
const users = schema.users

/**
 * سرنخ — خواندن و نوشتن، هر دو. فهرست نقشِ همان چیزی که منو نشان می‌دهد.
 *
 * یک‌بار امتحان شد که **ثبتِ** سرنخ به منشی هم داده شود (دکمهٔ «فقط پرسیده» در
 * پذیرش) و **مالک ردش کرد**: منشی با دو مفهومِ «مراجع» و «سرنخ» گیج می‌شود.
 * دوباره پیشنهادش نده. راهِ ورودِ سرنخِ کسی که هنوز بیمار نشده، `SMS.ir` است
 * (تصمیم مالک ۲۰۲۶-۰۸-۱۵).
 */
export const MARKETING_ROLES = ["management", "sales"] as const

/**
 * سرنخی که نقشِ `line` می‌سازد — فقط **معرفی**، نه کارِ بازاریابی.
 *
 * نوبتِ قطعیِ لاینِ دیگر برای این نقش بسته است (`POST /appointments`)، پس
 * به‌جایش نام و شمارهٔ مراجع را ثبت می‌کند تا در صفِ پیگیریِ منشی بنشیند
 * (تصمیم مالک ۲۰۲۶-۰۸-۱۶).
 *
 * میدانِ ورودی این‌جا تنگ می‌شود نه در `schema`: `leadCreateSchema` مشترکِ
 * فروش و لاین است و فیلدهای فروش باید برای فروش باز بمانند. بدون این:
 * - `ownerUserId` نیامده یعنی «مالِ خودم»، پس تکنسین در کارتِ «عملکرد پرسنل
 *   فروش» می‌نشست؛
 * - `source` دلخواه یعنی می‌شد معرفی را «اینستاگرام» جا زد و `CAC` کمپین را
 *   خراب کرد؛
 * - `campaignId` و `nextFollowUpAt` کارِ فروش‌اند و تکنسین نمی‌شناسدشان.
 */
/**
 * وقتی شمارهٔ معرفی از قبل سرنخِ باز دارد، حرفِ تکنسین به شکلِ **رویداد** روی
 * همان سرنخ می‌نشیند نه یک ردیفِ دوم. لاینِ مقصد داخلِ متن می‌آید چون
 * `lead_events` ستونِ لاین ندارد و بدونش منشی نمی‌داند این حرفِ تازه برای چیست.
 */
/** سقفِ متنِ ادغام‌شده — یادداشت جای گزارش نیست و بی‌سقف رشد می‌کند */
export const NOTE_MAX = 500

export function referralNote(body: Pick<LeadCreateInput, "note" | "lineId">): string {
  const parts = ["معرفی از لاین"]
  if (body.note) parts.push(body.note)
  return parts.join(" — ")
}

export function narrowLeadForLine(body: LeadCreateInput) {
  /**
   * `leadFields.phone` برای فروش `nullish` است (شمارهٔ کمپین گاهی بعداً
   * می‌آید)، ولی **معرفی بدون شماره اصلاً معرفی نیست**: منشی نمی‌تواند زنگ
   * بزند، `openLeadByPhone` هم رویش تکراری‌یاب ندارد، و اگر منشی «پرونده
   * بساز» را بزند یک بیمارِ بی‌شماره ساخته می‌شود.
   */
  if (!body.phone?.trim()) {
    throw new HttpError(400, "شماره تماس مراجع لازم است")
  }
  return {
    name: body.name,
    phone: body.phone,
    serviceId: body.serviceId,
    lineId: body.lineId,
    note: body.note,
    source: "referral" as const,
    // معرفی یعنی «این را تو بگیر» — بدون این، ردیف ساخته می‌شد و هیچ‌وقت به
    // صفِ منشی نمی‌رسید، یعنی کلِ مسیرِ معرفی بی‌اثر می‌شد
    forReception: true,
    campaignId: null,
    // صریح `null` — نه `undefined`، چون مسیر `undefined` را «مالِ خودم» می‌خواند
    ownerUserId: null,
    nextFollowUpAt: null,
  }
}

/**
 * نقش‌هایی که سرنخِ آماده را **مصرف** می‌کنند — منشی هم هست.
 *
 * این همان چیزی **نیست** که مالک رد کرد. آن‌بار به منشی **ثبتِ** سرنخ داده شده
 * بود و او باید مفهومِ تازه‌ای یاد می‌گرفت. اینجا منشی چیزی ثبت نمی‌کند: در
 * «پیگیری‌ها» یک نام و شماره و یادداشت می‌بیند و دکمه‌اش می‌گوید «پرونده بساز و
 * نوبت بده» — همان کاری که هر روز می‌کند. کلمهٔ «سرنخ» هیچ‌جا نیست.
 *
 * بدون این، منشی برای همان شخص از فرمِ عادی پرونده می‌سازد و انتسابِ کمپین
 * می‌شکند. `openLeadByPhone` آن حالت را هم می‌گیرد، ولی این مسیرِ **درست** است.
 *
 * ⚠️ فقط `convert` و ثبتِ رویداد. `GET /leads` و `POST /leads` هنوز
 * `MARKETING_ROLES`اند: منشی نه فهرستِ سرنخ می‌بیند نه سرنخ می‌سازد.
 *
 * ⚠️ نقشِ `sales` در `POST /patients` نیست ولی اینجا هست، یعنی از راه
 * `convert` **می‌تواند پروندهٔ بیمار بسازد**. عمدی است: تبدیلِ سرنخ کارِ خودِ
 * فروش است. اگر روزی مالک این را نخواست، `convert` فهرست نقشِ جدا می‌گیرد.
 */
export const LEAD_CONSUME_ROLES = ["management", "sales", "secretary"] as const

/**
 * برچسب فارسی وضعیت — **سمت سرور**، برای متنِ رویدادی که در دفترِ پیگیری
 * ذخیره می‌شود. رابط برچسب‌های خودش را دارد و این فایل را `import` نمی‌کند
 * (اینجا `drizzle` و `pg` هست و به بستهٔ کلاینت راه ندارد).
 */
export const LEAD_STATUS_LABEL = {
  new: "تازه",
  contacted: "تماس گرفته شد",
  consulted: "مشاوره گرفت",
  won: "تبدیل شد",
  lost: "ازدست‌رفته",
} as const

/** نامِ جایگزین وقتی خط فقط شماره است — لیستِ خامِ کمپین معمولاً همین است */
export const LEAD_NO_NAME = "بدون نام"

/** چند خطِ نامفهوم در پاسخ بازتاب شود — بیشتر از این گزارش نیست، نوفه است */
const MAX_INVALID = 20

/**
 * شماره را داخل توکن‌های یک خط پیدا می‌کند و می‌گوید **کجا** و **چند تا**.
 *
 * چرا نه «همهٔ تکه‌های رقمی را به هم بچسبان»: آن ساده‌تر بود ولی هر توکنِ عددیِ
 * اضافه کلِ خط را باطل می‌کرد — و رایج‌ترین شکل‌های `paste` از اکسل دقیقاً
 * همان‌اند: فهرستِ شماره‌دار (`۱- علی رضایی 0912…`)، ستونِ کد ملی، یا کسی که
 * دو شماره دارد. کاربر فقط می‌دید «۴۰ خط شمارهٔ درستی نداشت».
 *
 * حالا فقط تکه‌های **کنارِ هم** با هم امتحان می‌شوند، از بلندترین به کوتاه‌ترین،
 * پس `0912 111 2233` یک شماره است و `۱- علی 0912…` هم درست خوانده می‌شود.
 * وقتی دو شماره در یک خط باشد، اولی برنده است.
 */
function findPhone(tokens: string[], isDigits: (t: string) => boolean) {
  for (let i = 0; i < tokens.length; i++) {
    if (!isDigits(tokens[i]!)) continue
    let end = i
    while (end + 1 < tokens.length && isDigits(tokens[end + 1]!)) end++
    // بلندترین اول: `0912` تنها معتبر نیست ولی `0912 111 2233` هست
    for (let len = end - i + 1; len >= 1; len--) {
      const value = toMobile(tokens.slice(i, i + len).join(""))
      if (value) return { value, at: i, len }
    }
    i = end
  }
  return null
}

/**
 * متنِ چندخطیِ «نام و شماره» به ردیف.
 *
 * چرا سمتِ سرور و نه در فرم: تنها جایی که می‌شود تستش کرد بدونِ مرورگر، و
 * گزارشِ «کدام خط نامفهوم بود» باید از همان جایی بیاید که ردیف را می‌سازد.
 *
 * قاعده یکی است و هر سه شکلِ رایج را می‌گیرد: تکه‌های **رقمی** خط با هم جمع
 * می‌شوند و اگر موبایل شدند شماره‌اند، بقیه نام است. پس
 * `علی رضایی, 09121112233` و `0912 111 2233` و `09121112233 علی` هر سه کار
 * می‌کنند، بی‌آنکه سه شاخهٔ جدا لازم باشد.
 */
export function parseLeadLines(text: string): {
  rows: { name: string; phone: string }[]
  /** نمونه‌های خطِ نامفهوم — بریده، برای نشان‌دادن */
  invalid: string[]
  /** شمارِ **واقعیِ** خط‌های نامفهوم؛ با `invalid.length` یکی نیست */
  invalidCount: number
} {
  const rows: { name: string; phone: string }[] = []
  const invalid: string[] = []
  let invalidCount = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    // خط تیره و نقطه هم جداکننده‌اند: هم `علی رضایی-0912…` و `۲. مریم` را باز
    // می‌کنند هم `0912-111-2233` و `0912.111.2233` را — که تکه‌هایشان پایین‌تر
    // دوباره به هم می‌چسبند
    const tokens = line.split(/[,;|\t.)–—-]+|\s+/).filter(Boolean)
    const isDigits = (t: string) => /^[+\d()]+$/.test(toLatinDigits(t))
    const phone = findPhone(tokens, isDigits)
    if (!phone) {
      // سقف: ۲۰۰۰۰ نویسهٔ تک‌کاراکتری یعنی ده‌هزار خطِ نامفهوم که همه در پاسخ
      // بازتاب می‌شدند. بیست نمونه برای فهمیدنِ «چه شکلی غلط بود» کافی است
      invalidCount++
      if (invalid.length < MAX_INVALID) invalid.push(line.slice(0, 80))
      continue
    }
    const rest = tokens.slice(0, phone.at).concat(tokens.slice(phone.at + phone.len))
    // شمارهٔ ردیفِ فهرست (`۱- علی رضایی 0912…`) نام نیست. هیچ نامی با عددِ
    // تنهای کوتاه شروع نمی‌شود، پس فقط همین یکی و فقط در ابتدای خط
    if (rest.length && /^\d{1,3}$/.test(toLatinDigits(rest[0]!))) rest.shift()
    const name = rest.join(" ").trim()
    rows.push({ name: name || LEAD_NO_NAME, phone: phone.value })
  }
  return { rows, invalid, invalidCount }
}

/**
 * سرنخِ «هنوز باز» — نه تبدیل شده، نه سرد. همان چیزی که در فهرست تماس می‌ماند.
 */
export const OPEN_LEAD_STATUS = ["new", "contacted", "consulted"] as const

/**
 * سرنخِ بازِ همین شماره، یا `null`.
 *
 * **چرا وجود دارد:** ثبتِ پروندهٔ کلینیک خودش یک سرنخِ `won` می‌سازد. اگر منشی
 * به‌جای دکمهٔ «پرونده بساز و نوبت بده» فرمِ عادیِ پرونده را پر کند، دو ردیف
 * درست می‌شود — و بدتر از دو ردیف، **انتساب می‌شکند**: سرنخِ کمپین تا ابد
 * `new` می‌ماند (پس آن کمپین صفر تبدیل و `CAC`ِ بادکرده نشان می‌دهد) و ردیفِ
 * تازه `campaignId` ندارد (پس درآمدش به هیچ کمپینی نمی‌چسبد).
 *
 * گاردِ سمتِ رابط جواب نبود: هر پیامی که به منشی بگوید «این شماره سرنخ دارد»
 * دوباره مفهومِ «سرنخ» را روی میز پذیرش می‌آورد — همان چیزی که مالک رد کرد.
 * این‌طوری حتی اگر منشی **هرگز** دکمهٔ درست را نزند، داده درست می‌ماند.
 *
 * ⚠️ `phone` باید از قبل `normalizePhone` شده باشد — مقایسه دقیق است.
 *
 * تازه‌ترین سرنخِ باز برمی‌گردد، نه قدیمی‌ترین: اگر کسی از دو کمپین آمده باشد،
 * کمپینی که همین حالا او را آورده تازه‌ترین است.
 */
export async function openLeadByPhone(tx: Tx, phone: string | null | undefined) {
  if (!phone) return null
  const [row] = await tx
    .select({
      id: leads.id,
      campaignId: leads.campaignId,
      source: leads.source,
      // معرفیِ نقشِ `line` روی همین سرنخ ادغام می‌شود، پس متن و لاینِ فعلی لازم است
      note: leads.note,
      lineId: leads.lineId,
    })
    .from(leads)
    .where(and(eq(leads.phone, phone), inArray(leads.status, [...OPEN_LEAD_STATUS])))
    // شکنندهٔ تساوی لازم است: `created_at` پیش‌فرضش زمانِ **شروع تراکنش** است،
    // پس هر پانصد ردیفِ یک ورودِ گروهی دقیقاً یک `created_at` دارند و بدون
    // ستون دوم، «تازه‌ترین» غیرقطعی می‌شد
    .orderBy(desc(leads.createdAt), desc(leads.id))
    .limit(1)
  return row ?? null
}

/**
 * پروندهٔ بیمارِ همین شماره، یا `null` — همان صافیِ «از قبل بیمار است» که
 * `POST /leads/bulk` مجموعه‌ای دارد، برای مسیرهای تک‌ردیفی.
 *
 * **یک گارد، سه در:** `POST /leads` (نقش‌های بازاریابی)، `POST /patients` و
 * ساختِ پرونده در `POST /leads/:id/convert` همه از همین می‌گذرند. بدون آن،
 * شمارهٔ بیمارِ موجود سرنخِ تازه و بعد **پروندهٔ دوم** می‌ساخت — روی
 * `patients.phone` یکتایی نیست و هیچ قیدی نمی‌شکست.
 *
 * **فیلترِ دید (`ownerScope`) عمدی است، نه تزئینی:** پاسخِ «تکراری است» نباید
 * چیزی بگوید که فراخوان با `GET /patients` خودش نمی‌دید — همان قراری که
 * `v1.28` برای اوراکلِ `409` گذاشت. برای نقش‌های تمام‌دید (مدیریت، فروش،
 * منشی) یعنی چکِ کامل؛ برای نقشِ `line` فقط لاینِ خودش — استخر مشترک نه.
 *
 * ⚠️ `phone` باید از قبل `storablePhone` شده باشد — مقایسه دقیق است.
 *
 * قدیمی‌ترین پرونده برمی‌گردد نه تازه‌ترین: اگر از دورهٔ بی‌گارد دو ردیف با یک
 * شماره مانده باشد، پروندهٔ اصلی همان اولی است.
 */
/** هر دو مسیر ساخت بیمار این قفل را پیش از قفل سرنخ و تشخیص تکرار می‌گیرند. */
export function lockPatientCreation(tx: Tx, tenantId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"patient-create:" + tenantId}))`)
}

export async function patientByPhone(
  tx: Tx,
  session: Pick<SessionPayload, "role" | "lineId">,
  phone: string | null | undefined,
) {
  if (!phone) return null
  const [row] = await tx
    .select({ id: patients.id, code: patients.code })
    .from(patients)
    .where(and(eq(patients.phone, phone), ownerScope(session, patients.originLineId)))
    .orderBy(patients.createdAt, patients.id)
    .limit(1)
  return row ?? null
}

type LeadRefs = {
  campaignId?: string | null
  serviceId?: string | null
  lineId?: string | null
  ownerUserId?: string | null
}

/**
 * وجودِ هر `FK` **داخل** همان تراکنش چک می‌شود، وگرنه پیام کاربر خطای خام
 * پستگرس می‌شود. مقدارِ خالی یعنی نیامده و چکی لازم نیست.
 */
export async function assertLeadRefs(tx: Tx, refs: LeadRefs) {
  const checks = [
    [refs.campaignId, campaigns, "کمپین پیدا نشد"],
    [refs.serviceId, services, "خدمت پیدا نشد"],
    [refs.lineId, schema.serviceLines, "لاین پیدا نشد"],
    [refs.ownerUserId, users, "کارشناس فروش پیدا نشد"],
  ] as const
  for (const [value, table, message] of checks) {
    if (!value) continue
    const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.id, value)).limit(1)
    if (!row) throw new HttpError(400, message)
  }
}

/**
 * ستون‌های **جزئیات** یک سرنخ — نام‌های وصل‌شده تا رابط دوباره `fetch` نزند.
 * فهرست از این استفاده نمی‌کند: `leadListColumns` را ببین.
 */
export const leadColumns = {
  id: leads.id,
  name: leads.name,
  phone: leads.phone,
  source: leads.source,
  status: leads.status,
  campaignId: leads.campaignId,
  campaignName: campaigns.name,
  serviceId: leads.serviceId,
  serviceName: services.name,
  lineId: leads.lineId,
  ownerUserId: leads.ownerUserId,
  ownerName: users.name,
  nextFollowUpAt: leads.nextFollowUpAt,
  note: leads.note,
  forReception: leads.forReception,
  lostReason: leads.lostReason,
  convertedPatientId: leads.convertedPatientId,
  convertedAt: leads.convertedAt,
  createdAt: leads.createdAt,
  updatedAt: leads.updatedAt,
}

/**
 * ستون‌های **فهرست** — عمداً کم‌تر از جزئیات.
 *
 * فهرست تا صد ردیف در یک پاسخ می‌دهد و صفحهٔ `/leads` پیمایشش می‌کند؛ فرستادنِ
 * `note` در هر ردیف یعنی یادداشتِ آزادِ کارشناس (که در کلینیک می‌تواند علاقهٔ
 * درمانی باشد) در هر بار ورق‌زدن روی سیم می‌رود، بی‌آنکه چیزی رندر شود. همان
 * حساب برای `lostReason` و شناسه‌های داخلی. جزئیات از `GET /leads/:id` می‌آید.
 */
export const leadListColumns = {
  id: leads.id,
  name: leads.name,
  phone: leads.phone,
  source: leads.source,
  status: leads.status,
  campaignName: campaigns.name,
  serviceName: services.name,
  ownerName: users.name,
  nextFollowUpAt: leads.nextFollowUpAt,
  forReception: leads.forReception,
  createdAt: leads.createdAt,
}

/**
 * `CAC` — هزینهٔ جذبِ هر تبدیل. بدون تبدیل مخرج صفر است و عدد بی‌معنی می‌شود،
 * پس `null` برمی‌گردد و رابط «هنوز تبدیلی ندارد» می‌نویسد (همان قرارِ `DeltaPill`
 * با `previous = 0`). هزینهٔ صفر ولی معنی‌دار است: جذبِ رایگان.
 */
export function cacOf(cost: number, won: number): number | null {
  return won > 0 ? cost / won : null
}

/** `ROI` — بازگشت سرمایه. کمپین بی‌هزینه مخرج ندارد، پس نسبت هم ندارد */
export function roiOf(revenue: number, cost: number): number | null {
  return cost > 0 ? (revenue - cost) / cost : null
}

// `buildFunnel` در `v1.24` حذف شد: با ورودِ خودکارِ پذیرش (`v1.23`) هر پروندهٔ
// تازه مستقیم `won` می‌شود، پس قیف یک پلهٔ صددرصدی بود و هیچ‌چیز یاد نمی‌داد.

