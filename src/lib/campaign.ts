// موتور کمپین پیامکی (v1.49) — انتخاب مخاطب، صف‌کردن دسته، و تطبیق پاسخ.
//
// ارسال از اینجا انجام **نمی‌شود**: مثل هر پیامک دیگری، فقط ردیف در
// `sms_outbox` می‌نشیند و `POST /sms/send-queued` آن را به سرویس‌دهنده می‌دهد.
// همان قاعدهٔ `v1.31`، بی‌استثنا.
import { sql } from "drizzle-orm"
import { z } from "zod"
import type { Tx } from "@/db"
import { toMobile } from "./digits"

/**
 * بخشِ بانک مخاطبان (Phase 0/1).
 *
 * جنسیت و بازهٔ سنی اختیاری‌اند. منطقه **اجباری** است مگر «همه‌ی مناطق»
 * صریح باشد (`allZones: true`). خالی‌بودنِ zones دیگر به‌معنی «همه» نیست —
 * یعنی هیچ‌کس (صف/شمارش رد می‌شود).
 */
export const audienceSchema = z
  .object({
    gender: z.enum(["male", "female"]).optional(),
    ageBand: z.string().trim().max(32).optional(),
    zones: z.array(z.string().trim().max(120)).max(40).optional(),
    /** صریح «همه‌ی مناطق» — بدون این، zones باید غیرخالی باشد */
    allZones: z.boolean().optional(),
    /** Phase 5: حذف کسانی که در N روز اخیر هر پیامکی گرفته‌اند */
    excludeMessagedWithinDays: z.number().int().min(1).max(3650).optional(),
    /** پیش‌فرض true — احترام به لیست سیاه */
    respectSuppressions: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.allZones) return
    if (!val.zones?.length) {
      ctx.addIssue({
        code: "custom",
        message: "منطقه را انتخاب کنید یا «همه‌ی مناطق» را بزنید",
        path: ["zones"],
      })
    }
  })
export type Audience = z.infer<typeof audienceSchema>

/** مخاطبِ بخش آمادهٔ صف/شمارش است؟ (zones یا allZones) */
export function isAudienceReady(audience: Pick<Audience, "zones" | "allZones">): boolean {
  return Boolean(audience.allZones || (audience.zones && audience.zones.length > 0))
}

/** نرمال‌سازی برای قفل اسنپ‌شات صافی (Phase 2) */
export function normalizeAudience(audience: Audience): Audience {
  const extras = {
    ...(audience.excludeMessagedWithinDays !== undefined
      ? { excludeMessagedWithinDays: audience.excludeMessagedWithinDays }
      : {}),
    respectSuppressions: audience.respectSuppressions !== false,
  }
  if (audience.allZones) {
    return {
      ...(audience.gender ? { gender: audience.gender } : {}),
      ...(audience.ageBand ? { ageBand: audience.ageBand } : {}),
      allZones: true,
      ...extras,
    }
  }
  return {
    ...(audience.gender ? { gender: audience.gender } : {}),
    ...(audience.ageBand ? { ageBand: audience.ageBand } : {}),
    zones: [...(audience.zones ?? [])].map((z) => z.trim()).filter(Boolean).sort(),
    ...extras,
  }
}

export function audiencesEqual(a: Audience, b: Audience): boolean {
  return JSON.stringify(normalizeAudience(a)) === JSON.stringify(normalizeAudience(b))
}

/** پارس صافی از querystring شمارش — برای تست و GET */
export function parseAudienceSearchParams(params: URLSearchParams): Audience | null {
  const allZonesRaw = params.get("allZones")
  const allZones = allZonesRaw === "1" || allZonesRaw === "true" ? true : undefined
  const parsed = audienceSchema.safeParse({
    gender: params.get("gender") ?? undefined,
    ageBand: params.get("ageBand") ?? undefined,
    zones: params.get("zones")?.split(",").filter(Boolean) ?? undefined,
    allZones,
  })
  return parsed.success ? parsed.data : null
}

/**
 * ترتیبِ پیمایشِ بخش — عمداً **کلِ پیشوندِ ایندکس**
 * `marketing_contacts_segment`، نه فقط `mobile`.
 *
 * این را دادهٔ واقعی نشان داد، نه حدس. با `order by mobile` برنامه‌ریز
 * `marketing_contacts_tenant_mobile` را برمی‌داشت تا ترتیب را رایگان بگیرد و
 * بعد **۵۵۲٬۲۴۲ ردیف را فیلتر می‌کرد** — ۲۶۷ میلی‌ثانیه و ۵۸۴ هزار بافر برای
 * هزار شماره. با ترتیبِ کامل، همان پرس‌وجو ۶۶ میلی‌ثانیه و یک‌پنجم بافر است و
 * ایندکسِ درست را می‌گیرد.
 */
const SEGMENT_ORDER = sql`mc.gender, mc.age_band, mc.zone, mc.mobile`

/** صافی جنسیت/سن برای فهرست مناطق — بدون قید منطقه */
function genderAgeWhere(audience: Pick<Audience, "gender" | "ageBand">) {
  const parts = [sql`mc.tenant_id = current_setting('app.tenant_id')::uuid`]
  if (audience.gender) parts.push(sql`mc.gender = ${audience.gender}`)
  if (audience.ageBand) parts.push(sql`mc.age_band = ${audience.ageBand}`)
  return sql.join(parts, sql` and `)
}

/**
 * صافی کامل بخش برای شمارش/صف.
 * بدون `allZones` و بدون zones → `false` (هیچ‌کس)، نه «همه».
 */
function audienceWhere(audience: Audience) {
  const parts = [genderAgeWhere(audience)]
  if (audience.allZones) {
    // همهٔ مناطق — قید zone نمی‌آید
  } else if (audience.zones?.length) {
    // آرایه از راه `json` می‌رود، نه پارامترِ آرایه‌ای: `drizzle` آرایهٔ
    // `JavaScript` را رشتهٔ ساده می‌فرستد و `Postgres` با `22P02` ردش می‌کند.
    parts.push(
      sql`mc.zone in (select value from json_array_elements_text(${JSON.stringify(audience.zones)}::json))`,
    )
  } else {
    parts.push(sql`false`)
  }
  if (audience.respectSuppressions !== false) {
    parts.push(sql`not exists (
      select 1 from sms_marketing_suppressions s
      where s.tenant_id = current_setting('app.tenant_id')::uuid
        and s.phone = mc.mobile
    )`)
  }
  if (audience.excludeMessagedWithinDays) {
    parts.push(sql`not exists (
      select 1 from sms_outbox o
      where o.tenant_id = current_setting('app.tenant_id')::uuid
        and o.to_phone = mc.mobile
        and o.status in ('queued', 'sending', 'sent')
        and coalesce(o.sent_at, o.created_at) >= (timezone('Asia/Tehran', now()) - (${audience.excludeMessagedWithinDays}::text || ' days')::interval)
    )`)
  }
  return sql.join(parts, sql` and `)
}

/**
 * «هنوز پیام نگرفته‌ها» — قلبِ هم ضدتکرار، هم ادامه‌دادن.
 *
 * هیچ نشانگری ذخیره نمی‌شود؛ باقی‌مانده **مشتق** است از «عضو بخش که برای
 * **این** کمپین ردیف ندارد». پس همان خانم هم کمپین لاغری را می‌گیرد هم
 * بوتاکس را، ولی هیچ‌کدام را دو بار — و هیچ نشانگری نمی‌تواند با واقعیت
 * واگرا شود.
 */
function notYetMessaged(campaignId: string) {
  return sql`not exists (
    select 1 from sms_outbox o
    where o.tenant_id = current_setting('app.tenant_id')::uuid
      and o.campaign_id = ${campaignId}
      and o.to_phone = mc.mobile
  )`
}

export type SegmentCounts = { total: number; remaining: number }

/** شمارِ کلِ بخش و شمارِ باقی‌ماندهٔ همین کمپین */
export async function segmentCounts(
  tx: Tx,
  campaignId: string,
  audience: Audience,
): Promise<SegmentCounts> {
  const where = audienceWhere(audience)
  const rows = await tx.execute<{ total: string; remaining: string }>(sql`
    select
      count(*)::text as total,
      count(*) filter (where ${notYetMessaged(campaignId)})::text as remaining
    from marketing_contacts mc
    where ${where}
  `)
  const row = rows.rows[0]
  return { total: Number(row?.total ?? 0), remaining: Number(row?.remaining ?? 0) }
}

export type QueueResult = { queued: number; remaining: number }

/**
 * دستهٔ بعدی را صف می‌کند — یک دستور، اتمیک و ایدمپوتنت.
 *
 * `on conflict do nothing` روی `sms_outbox_campaign_phone_unique` می‌نشیند، پس
 * دوبار کلیک، تلاش دوبارهٔ مرورگر، و اجرای هم‌زمان هیچ‌کدام ردیف تکراری
 * نمی‌سازند.
 */
export async function queueSegmentBatch(
  tx: Tx,
  input: {
    campaignId: string
    audience: Audience
    body: string
    line: string
    count: number
    createdBy: string | null
  },
): Promise<QueueResult> {
  const { campaignId, audience, body, line, count, createdBy } = input
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into sms_outbox (tenant_id, kind, campaign_id, line_number, to_phone, body, created_by)
    select current_setting('app.tenant_id')::uuid, 'campaign', ${campaignId}, ${line}, mc.mobile, ${body}, ${createdBy}
    from marketing_contacts mc
    where ${audienceWhere(audience)} and ${notYetMessaged(campaignId)}
    order by ${SEGMENT_ORDER}
    limit ${count}
    on conflict do nothing
    returning id
  `)
  const { remaining } = await segmentCounts(tx, campaignId, audience)
  return { queued: inserted.rows.length, remaining }
}

export type ListQueueResult = { queued: number; duplicates: number; invalid: number }

/**
 * صف‌کردن یک فهرست دستی.
 *
 * شماره‌های نامعتبر شمرده و **رد** می‌شوند، نه اینکه بی‌صدا ذخیره شوند؛ و
 * تکراری‌ها از همان ایندکس یکتا رد می‌خورند، پس اپراتور می‌فهمد از صد شماره‌ای
 * که چسبانده، چند تا واقعاً رفت. شماره‌های دستی عمداً وارد بانک مخاطبان
 * **نمی‌شوند** — بانک، دادهٔ ایمپورت‌شده است، نه هر چیزی که کسی تایپ کرده.
 */
export async function queuePhoneList(
  tx: Tx,
  input: { campaignId: string; phones: string[]; body: string; line: string; createdBy: string | null },
): Promise<ListQueueResult> {
  const { campaignId, phones, body, line, createdBy } = input
  const normalized = phones.map(toMobile).filter((p): p is string => p !== null)
  const invalid = phones.length - normalized.length
  const unique = [...new Set(normalized)]
  if (unique.length === 0) return { queued: 0, duplicates: 0, invalid }

  const inserted = await tx.execute<{ id: string }>(sql`
    insert into sms_outbox (tenant_id, kind, campaign_id, line_number, to_phone, body, created_by)
    select current_setting('app.tenant_id')::uuid, 'campaign', ${campaignId}, ${line}, phone, ${body}, ${createdBy}
    from json_array_elements_text(${JSON.stringify(unique)}::json) as phone
    on conflict do nothing
    returning id
  `)
  return {
    queued: inserted.rows.length,
    duplicates: unique.length - inserted.rows.length,
    invalid,
  }
}

export type ZoneSummary = {
  zone: string
  count: number
  regions: { region: string; count: number }[]
  moreRegions: number
}

/**
 * مناطق بعلاوهٔ محله‌هایشان — خوراک شبکهٔ انتخاب و پاپ‌آورِ `hover`.
 *
 * فقط **پرتکرارترین** محله‌های هر منطقه برمی‌گردد و بقیه در `moreRegions`
 * شمرده می‌شود. دلیلش دادهٔ واقعی است: ستون `REGION` مبدأ نام تمیز محله نیست،
 * تکه‌ای از آدرس است — هزاران مقدار یکتا در کل بانک. سرِ فهرست نام‌های واقعی
 * می‌نشیند (نام‌های رایج محله) و دنباله زباله است. نمایش همه،
 * پاپ‌آور را بی‌مصرف می‌کرد.
 */
export async function zoneSummaries(
  tx: Tx,
  audience: Pick<Audience, "gender" | "ageBand">,
  topRegions = 12,
): Promise<ZoneSummary[]> {
  const rows = await tx.execute<{
    zone: string
    total: string
    regions: { region: string; count: number }[] | null
    distinct_regions: string
  }>(sql`
    with scoped as (
      select mc.zone, mc.region
      from marketing_contacts mc
      where ${genderAgeWhere(audience)}
    ),
    per_region as (
      select zone, region, count(*)::int as n,
             row_number() over (partition by zone order by count(*) desc, region) as rank
      from scoped
      where region is not null
      group by zone, region
    )
    select
      s.zone,
      count(*)::text as total,
      (select count(*) from per_region p where p.zone = s.zone)::text as distinct_regions,
      (
        select coalesce(json_agg(json_build_object('region', p.region, 'count', p.n) order by p.rank), '[]'::json)
        from per_region p where p.zone = s.zone and p.rank <= ${topRegions}
      ) as regions
    from scoped s
    group by s.zone
    order by count(*) desc
  `)
  return rows.rows.map((r) => ({
    zone: r.zone,
    count: Number(r.total),
    regions: r.regions ?? [],
    moreRegions: Math.max(Number(r.distinct_regions) - topRegions, 0),
  }))
}

/** بازه‌های سنی و جنسیت‌هایی که واقعاً در بانک هست — منو از داده می‌آید، نه از کد */
export async function segmentFacets(tx: Tx): Promise<{ gender: string; ageBand: string; count: number }[]> {
  const rows = await tx.execute<{ gender: string; age_band: string; n: string }>(sql`
    select gender, age_band, count(*)::text as n
    from marketing_contacts
    where tenant_id = current_setting('app.tenant_id')::uuid
    group by 1, 2
    order by 1, 2
  `)
  return rows.rows.map((r) => ({ gender: r.gender, ageBand: r.age_band, count: Number(r.n) }))
}
