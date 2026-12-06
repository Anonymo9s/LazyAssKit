/**
 * مخاطب از پروندهٔ بیماران (Phase 4).
 * سن از birth_date به‌وقت تهران؛ بدون ذخیرهٔ عدد سن.
 */
import { sql } from "drizzle-orm"
import { z } from "zod"
import type { Tx } from "@/db"
import { toMobile } from "./digits"

export const patientAudienceSchema = z.object({
  minAge: z.number().int().min(0).max(120).optional(),
  maxAge: z.number().int().min(0).max(120).optional(),
  /** لاین مالک؛ null در آرایه یعنی استخر مشترک کلینیک — اینجا با includeClinicPool */
  originLineIds: z.array(z.uuid()).max(40).optional(),
  includeClinicPool: z.boolean().optional(),
  serviceLineIds: z.array(z.uuid()).max(40).optional(),
  categoryIds: z.array(z.uuid()).max(40).optional(),
  /** آخرین خدمت تأییدشده در N روز اخیر */
  lastVisitWithinDays: z.number().int().min(1).max(3650).optional(),
  /** آخرین خدمت تأییدشده قدیمی‌تر از N روز (یا بدون خدمت) */
  lastVisitNotWithinDays: z.number().int().min(1).max(3650).optional(),
  minSpendRials: z.number().int().min(0).optional(),
  minVisitCount: z.number().int().min(1).max(10_000).optional(),
  /** پیش‌فرض true در resolve */
  requireValidPhone: z.boolean().optional(),
  excludeMessagedWithinDays: z.number().int().min(1).max(3650).optional(),
  respectSuppressions: z.boolean().optional(),
})

export type PatientAudience = z.infer<typeof patientAudienceSchema>

export function isPatientAudienceReady(a: PatientAudience): boolean {
  // حداقل یک صافی معنادار یا صریح «همه با تلفن معتبر»
  return (
    a.minAge !== undefined ||
    a.maxAge !== undefined ||
    (a.originLineIds?.length ?? 0) > 0 ||
    a.includeClinicPool === true ||
    (a.serviceLineIds?.length ?? 0) > 0 ||
    (a.categoryIds?.length ?? 0) > 0 ||
    a.lastVisitWithinDays !== undefined ||
    a.lastVisitNotWithinDays !== undefined ||
    a.minSpendRials !== undefined ||
    a.minVisitCount !== undefined ||
    a.requireValidPhone !== false
  )
}

export function normalizePatientAudience(a: PatientAudience): PatientAudience {
  return {
    ...(a.minAge !== undefined ? { minAge: a.minAge } : {}),
    ...(a.maxAge !== undefined ? { maxAge: a.maxAge } : {}),
    ...(a.originLineIds?.length ? { originLineIds: [...a.originLineIds].sort() } : {}),
    ...(a.includeClinicPool ? { includeClinicPool: true } : {}),
    ...(a.serviceLineIds?.length ? { serviceLineIds: [...a.serviceLineIds].sort() } : {}),
    ...(a.categoryIds?.length ? { categoryIds: [...a.categoryIds].sort() } : {}),
    ...(a.lastVisitWithinDays !== undefined ? { lastVisitWithinDays: a.lastVisitWithinDays } : {}),
    ...(a.lastVisitNotWithinDays !== undefined
      ? { lastVisitNotWithinDays: a.lastVisitNotWithinDays }
      : {}),
    ...(a.minSpendRials !== undefined ? { minSpendRials: a.minSpendRials } : {}),
    ...(a.minVisitCount !== undefined ? { minVisitCount: a.minVisitCount } : {}),
    requireValidPhone: a.requireValidPhone !== false,
    ...(a.excludeMessagedWithinDays !== undefined
      ? { excludeMessagedWithinDays: a.excludeMessagedWithinDays }
      : {}),
    respectSuppressions: a.respectSuppressions !== false,
  }
}

function notYetMessagedPatient(campaignId: string) {
  return sql`not exists (
    select 1 from sms_outbox o
    where o.tenant_id = current_setting('app.tenant_id')::uuid
      and o.campaign_id = ${campaignId}
      and o.to_phone = p.phone
  )`
}

/** پایهٔ بیماران واجد شرایط (قبل از ضدتکرار کمپین) */
function patientAudienceWhere(audience: PatientAudience) {
  const a = normalizePatientAudience(audience)
  const parts = [sql`p.tenant_id = current_setting('app.tenant_id')::uuid`]

  if (a.requireValidPhone !== false) {
    parts.push(sql`p.phone ~ '^09[0-9]{9}$'`)
  } else {
    parts.push(sql`p.phone is not null and length(btrim(p.phone)) > 0`)
  }

  // سن از تاریخ تولد به‌وقت تهران
  if (a.minAge !== undefined || a.maxAge !== undefined) {
    parts.push(sql`p.birth_date is not null`)
    const ageExpr = sql`(date_part('year', age((timezone('Asia/Tehran', now()))::date, p.birth_date)))::int`
    if (a.minAge !== undefined) parts.push(sql`${ageExpr} >= ${a.minAge}`)
    if (a.maxAge !== undefined) parts.push(sql`${ageExpr} <= ${a.maxAge}`)
  }

  if (a.originLineIds?.length || a.includeClinicPool) {
    const lineConds = []
    if (a.originLineIds?.length) {
      lineConds.push(
        sql`p.origin_line_id in (select value::uuid from json_array_elements_text(${JSON.stringify(a.originLineIds)}::json))`,
      )
    }
    if (a.includeClinicPool) lineConds.push(sql`p.origin_line_id is null`)
    parts.push(sql`(${sql.join(lineConds, sql` or `)})`)
  }

  if (a.serviceLineIds?.length) {
    parts.push(sql`exists (
      select 1 from service_records sr
      where sr.tenant_id = p.tenant_id and sr.patient_id = p.id
        and sr.confirmed_at is not null
        and sr.line_id in (select value::uuid from json_array_elements_text(${JSON.stringify(a.serviceLineIds)}::json))
    )`)
  }

  if (a.categoryIds?.length) {
    parts.push(sql`exists (
      select 1 from service_records sr
      join service_catalog sc on sc.id = sr.service_id
      where sr.tenant_id = p.tenant_id and sr.patient_id = p.id
        and sr.confirmed_at is not null
        and sc.category_id in (select value::uuid from json_array_elements_text(${JSON.stringify(a.categoryIds)}::json))
    )`)
  }

  if (a.lastVisitWithinDays !== undefined) {
    parts.push(sql`exists (
      select 1 from service_records sr
      where sr.tenant_id = p.tenant_id and sr.patient_id = p.id
        and sr.confirmed_at is not null
        and sr.performed_at >= (timezone('Asia/Tehran', now()) - (${a.lastVisitWithinDays}::text || ' days')::interval)
    )`)
  }

  if (a.lastVisitNotWithinDays !== undefined) {
    parts.push(sql`not exists (
      select 1 from service_records sr
      where sr.tenant_id = p.tenant_id and sr.patient_id = p.id
        and sr.confirmed_at is not null
        and sr.performed_at >= (timezone('Asia/Tehran', now()) - (${a.lastVisitNotWithinDays}::text || ' days')::interval)
    )`)
  }

  if (a.minVisitCount !== undefined || a.minSpendRials !== undefined) {
    const having = []
    if (a.minVisitCount !== undefined) having.push(sql`count(*)::int >= ${a.minVisitCount}`)
    if (a.minSpendRials !== undefined) {
      having.push(sql`coalesce(sum(sr.amount - sr.discount), 0) >= ${a.minSpendRials}`)
    }
    parts.push(sql`exists (
      select 1 from service_records sr
      where sr.tenant_id = p.tenant_id and sr.patient_id = p.id and sr.confirmed_at is not null
      group by sr.patient_id
      having ${sql.join(having, sql` and `)}
    )`)
  }

  if (a.respectSuppressions !== false) {
    parts.push(sql`not exists (
      select 1 from sms_marketing_suppressions s
      where s.tenant_id = current_setting('app.tenant_id')::uuid
        and s.phone = p.phone
    )`)
  }
  if (a.excludeMessagedWithinDays) {
    parts.push(sql`not exists (
      select 1 from sms_outbox o
      where o.tenant_id = current_setting('app.tenant_id')::uuid
        and o.to_phone = p.phone
        and o.status in ('queued', 'sending', 'sent')
        and coalesce(o.sent_at, o.created_at) >= (timezone('Asia/Tehran', now()) - (${a.excludeMessagedWithinDays}::text || ' days')::interval)
    )`)
  }

  return sql.join(parts, sql` and `)
}

export async function patientSegmentCounts(
  tx: Tx,
  campaignId: string,
  audience: PatientAudience,
): Promise<{ total: number; remaining: number }> {
  const where = patientAudienceWhere(audience)
  const rows = await tx.execute<{ total: string; remaining: string }>(sql`
    select
      count(*)::text as total,
      count(*) filter (where ${notYetMessagedPatient(campaignId)})::text as remaining
    from patients p
    where ${where}
  `)
  const row = rows.rows[0]
  return { total: Number(row?.total ?? 0), remaining: Number(row?.remaining ?? 0) }
}

export async function queuePatientSegmentBatch(
  tx: Tx,
  input: {
    campaignId: string
    audience: PatientAudience
    body: string
    line: string
    count: number
    createdBy: string | null
  },
): Promise<{ queued: number; remaining: number }> {
  const { campaignId, audience, body, line, count, createdBy } = input
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into sms_outbox (tenant_id, kind, campaign_id, line_number, to_phone, body, created_by)
    select current_setting('app.tenant_id')::uuid, 'campaign', ${campaignId}, ${line}, p.phone, ${body}, ${createdBy}
    from patients p
    where ${patientAudienceWhere(audience)} and ${notYetMessagedPatient(campaignId)}
    order by p.phone
    limit ${count}
    on conflict do nothing
    returning id
  `)
  const { remaining } = await patientSegmentCounts(tx, campaignId, audience)
  return { queued: inserted.rows.length, remaining }
}

/** پیش‌نمایش ماسک‌شده */
export async function previewPatientSegment(
  tx: Tx,
  campaignId: string,
  audience: PatientAudience,
  limit = 10,
): Promise<{ mobileMasked: string; name: string }[]> {
  const { maskPhone } = await import("./digits")
  const rows = await tx.execute<{ phone: string; name: string }>(sql`
    select p.phone, p.name
    from patients p
    where ${patientAudienceWhere(audience)} and ${notYetMessagedPatient(campaignId)}
    order by p.phone
    limit ${limit}
  `)
  return rows.rows.map((r) => ({
    mobileMasked: maskPhone(toMobile(r.phone) ?? r.phone),
    name: r.name,
  }))
}
