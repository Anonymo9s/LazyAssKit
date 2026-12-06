import { and, eq, gte, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { tehranIsoDate } from "@/lib/date"
import { weekWindow } from "@/lib/recall"
import { canReadOwner } from "@/lib/scope"
import { readDepositCustom } from "@/lib/cash-deposit"
import { buildAvailability, parseSchedule, type BookedSlot } from "@/lib/shifts"

const appts = schema.appointments
const providers = schema.providers
const patients = schema.patients
const services = schema.serviceCatalog
const tenants = schema.tenants

/**
 * شبکهٔ هفت‌روزه × شیفت برای مودال ثبت نوبت (طرح `1c`).
 *
 * عمداً **لاین‌محور نیست**: خروجی فقط شمار، سطح شلوغی، نام ارائه‌دهنده و بازهٔ
 * اشغال‌شده است — هیچ نام یا کد بیماری برنمی‌گردد. محدودکردنش به لاین کاربر
 * یعنی منشیِ لاین، ساعتِ اشغال‌شدهٔ لاین دیگر را خالی می‌بیند و مستقیم به `409`
 * می‌خورد.
 */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  // شنبهٔ هفته؛ نیامدنش یعنی هفتهٔ دربرگیرندهٔ امروزِ تهران
  const weekParam = params.get("week") ?? tehranIsoDate(new Date())
  const window = weekWindow(weekParam)
  if (!window) return jsonError(400, "هفته نامعتبر است (YYYY-MM-DD)")
  // `window.from` نیمه‌شب تهران است، یعنی ۲۰:۳۰ روزِ قبل به وقت UTC —
  // بریدن مستقیم رشتهٔ ISO جمعه را برمی‌گرداند نه شنبه
  const weekStart = tehranIsoDate(window.from)

  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    const schedule = parseSchedule(tenant?.config)

    const rows = await tx
      .select({
        id: appts.id,
        startsAt: appts.startsAt,
        endsAt: appts.endsAt,
        providerId: appts.providerId,
        providerName: providers.name,
        patientId: patients.id,
        patientName: patients.name,
        patientOriginLineId: patients.originLineId,
        serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then 'مراجع خود لاین' end, ${appts.note}, 'نوبت')`,
        status: appts.status,
        // علت لغو/غیبت (v1.32) — جمع می‌شد ولی هیچ‌جا نشان داده نمی‌شد؛ روی
        // ردیفِ کم‌رنگِ همین شبکه می‌نشیند تا مدیریت بداند نوبت چرا از دست رفت
        cancelReason: appts.cancelReason,
        prepaidAmount: appts.prepaidAmount,
        custom: appts.custom,
      })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .leftJoin(providers, eq(providers.id, appts.providerId))
      // طرح `3b` ردیف لغوشده و غیبت را هم در فهرست ساعت نشان می‌دهد، پس همه
      // وضعیت‌ها خوانده می‌شوند؛ `buildAvailability` فقط اشغال‌کننده‌ها را می‌شمارد
      // و کلاینت هم برای «پر بودن» از همان قاعده استفاده می‌کند
      .where(and(gte(appts.startsAt, window.from), lt(appts.startsAt, window.to)))

    // نام بیمار فقط برای ردیف‌هایی برمی‌گردد که همین کاربر حق دیدنشان را دارد.
    // نقش «لاین» بازهٔ اشغال‌شدهٔ لاین دیگر و استخر مشترک را می‌بیند (وگرنه
    // به `409` می‌خورد) ولی نامشان را نه.
    const canSeeName = (originLineId: string | null) => canReadOwner(session, originLineId)

    const booked: BookedSlot[] = rows.map((r) => {
      const visible = canSeeName(r.patientOriginLineId)
      return {
        // شناسه فقط برای ردیف‌هایی که همین کاربر حق دیدنشان را دارد — نقش
        // «لاین» نباید بتواند وضعیت نوبت لاین دیگر را عوض کند
        id: visible ? r.id : null,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        providerId: r.providerId,
        providerName: r.providerName,
        // شناسهٔ بیمار هم پشتِ همان گارد است: بی آن، ردیفِ لاین دیگر لینکِ
        // بازکردنی می‌شد که خودِ `GET /patients/:id` بعداً `404` می‌داد
        patientId: visible ? r.patientId : null,
        patientName: visible ? r.patientName : null,
        serviceName: visible ? r.serviceName : null,
        status: r.status,
        // علت هم دادهٔ بیمار است — همان قاعدهٔ نام
        cancelReason: visible ? r.cancelReason : null,
        depositAmount: visible
          ? (() => {
              const d = readDepositCustom(r.custom)
              if (d.phase !== "held" && d.phase !== "pending_no_show") return null
              if (d.amount > 0) return d.amount
              return r.prepaidAmount > 0 ? r.prepaidAmount : null
            })()
          : null,
      }
    })

    // برنامهٔ شیفت هفتگی — نام روی کارت شیفت از اینجا می‌آید، نه از نوبت‌ها،
    // وگرنه هفتهٔ خالی کارت‌های بی‌نام می‌داد
    const roster = await tx
      .select({
        providerName: schema.providers.name,
        weekday: schema.shiftAssignments.weekday,
        shiftKey: schema.shiftAssignments.shiftKey,
      })
      .from(schema.shiftAssignments)
      .innerJoin(schema.providers, eq(schema.providers.id, schema.shiftAssignments.providerId))
      .orderBy(schema.providers.name)

    return {
      week: weekStart,
      shifts: schedule.shifts,
      days: buildAvailability(weekStart, schedule, booked, roster),
    }
  })
  // پاسخ نام کارکنان و (محدود به دسترسی) نام بیمار دارد — نباید کش شود.
  // `Vary: Cookie` چون خروجی به نقشِ نشست وابسته است: همان هفته برای نقش «لاین»
  // نام‌های کمتری برمی‌گرداند.
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
},
// همان فهرست نقش‌های فهرست نوبت‌ها — این مسیر خوراک همان صفحه است
["management", "secretary", "line", "sales"])
