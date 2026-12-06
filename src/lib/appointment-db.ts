// پل دیتابیس نوبت‌دهی — نوبت تکراری و قفل، مشترک بین ایجاد و ویرایش
// (مسیرهای Next نمی‌توانند چیزی جز handler صادر کنند، پس اینجا زندگی می‌کند)
import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { OCCUPYING_STATUSES } from "./appointment"

const appts = schema.appointments

type ExactDuplicateQuery = {
  patientId: string
  /** `null` = نوبتِ بی‌خدمت (۲۰۲۶-۱۰-۱۰)؛ آن‌وقت ارائه‌دهنده جای خدمت را می‌گیرد */
  serviceId: string | null
  providerId?: string | null
  start: Date
  end: Date
  /** هنگام ویرایش، خود نوبت duplicate خودش نیست. */
  excludeId?: string
}

/**
 * تکراریِ دقیق مستقل از ارائه‌دهنده است: همان بیمار، همان خدمت و همان دو مرز
 * زمانی. فقط ردیف‌های اشغال‌کننده مانع‌اند؛ لغو/غیبت بازه را آزاد می‌کنند.
 * فراخوان باید زیر `lockAppointments` باشد تا check+write اتمیک بماند.
 */
export function exactAppointmentDuplicateWhere(q: ExactDuplicateQuery): SQL | undefined {
  return and(
    inArray(appts.status, [...OCCUPYING_STATUSES]),
    eq(appts.patientId, q.patientId),
    q.serviceId ? eq(appts.serviceId, q.serviceId) : isNull(appts.serviceId),
    // دوبار زدنِ «افزودن نوبت»ِ بی‌خدمت همان بیمار و همان ارائه‌دهنده است
    q.serviceId ? undefined : q.providerId ? eq(appts.providerId, q.providerId) : isNull(appts.providerId),
    eq(appts.startsAt, q.start),
    eq(appts.endsAt, q.end),
    q.excludeId ? ne(appts.id, q.excludeId) : undefined,
  )
}

export async function findExactAppointmentDuplicate(
  tx: Tx,
  q: ExactDuplicateQuery,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: appts.id })
    .from(appts)
    .where(exactAppointmentDuplicateWhere(q))
    .limit(1)

  return row?.id ?? null
}

/*
 * تداخلِ ارائه‌دهنده دیگر **خطا نیست** (تصمیم مالک ۲۰۲۶-۰۹-۳۰): در یک ساعت چند
 * نوبت برای یک ارائه‌دهنده عادی است (مشاوره‌های کوتاه، لیزر چندنفره). تنها
 * گاردهای مانده: نوبتِ تکراریِ همان بیمار و خدمت در همان زمان، و «یک نفر داخل»
 * در `PATCH` هنگام `in_visit`. `findClash` حذف شد؛ شبکهٔ نوبت‌ها ردیف‌های همان
 * ساعت را نشان می‌دهد تا منشی آگاهانه اضافه کند.
 */

/**
 * قفل نوبت‌های مستأجر تا چک تداخل و درج اتمیک بمانند.
 * ponytail: قفل سراسری per-tenant — اگر روزی throughput مهم شد، per-اتاق/ارائه‌دهنده شود.
 */
export function lockAppointments(tx: Tx, tenantId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"appointments:" + tenantId}))`)
}
