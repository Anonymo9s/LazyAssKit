import { and, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { shiftScheduleSchema } from "@/lib/schemas"
import { parseSchedule, ROSTER_PROVIDER_TYPE } from "@/lib/shifts"

const assignments = schema.shiftAssignments
const providers = schema.providers
const tenants = schema.tenants

/**
 * برنامهٔ شیفت هفتگی — کدام پزشک کدام روز کدام شیفت.
 * الگوی تکرارشوندهٔ هفتگی است، نه تاریخ‌به‌تاریخ (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
 */
export const GET = withAuth(async (_request, { session }) => {
  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    const schedule = parseSchedule(tenant?.config)

    // فقط پزشک‌ها برنامهٔ شیفت دارند (تصمیم مالک) — تکنسین و واحد بیرون‌اند
    const doctors = await tx
      .select({ id: providers.id, name: providers.name })
      .from(providers)
      .where(eq(providers.type, ROSTER_PROVIDER_TYPE))
      .orderBy(providers.name)

    const rows = await tx
      .select({
        providerId: assignments.providerId,
        weekday: assignments.weekday,
        shiftKey: assignments.shiftKey,
      })
      .from(assignments)

    // آینهٔ allowlist خود `PUT` — کلاینت نقش را نمی‌داند و بدون این، دکمهٔ
    // ذخیره را به نقش «لاین» هم نشان می‌داد که فقط `403` می‌گرفت.
    // این فقط پنهان‌کردن است؛ گارد واقعی همان `withAuth` روی `PUT` است.
    const canEdit = session.role === "management" || session.role === "secretary"
    // روزهای تعطیل هم برمی‌گردند تا شبکه ستون هاشورخورده بکشد — تعطیلی در
    // `tenants.config` تعریف می‌شود، پس نباید ثابتِ داخل کلاینت باشد
    return {
      shifts: schedule.shifts,
      doctors,
      assignments: rows,
      canEdit,
      closedWeekdays: schedule.closedWeekdays,
    }
  })
  // برنامهٔ کارکنان است — کش نشود
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } })
},
// همان فهرست نقش‌های فهرست نوبت‌ها: پذیرش باید برنامه را ببیند
["management", "secretary", "line", "sales"])

/**
 * جایگزینی کاملِ برنامه. ویرایشگر یک شبکه است، پس فرستادن مجموعهٔ نهایی از
 * `POST`/`DELETE` per-خانه هم ساده‌تر است هم حالت نیمه‌نوشته نمی‌سازد.
 */
export const PUT = withAuth(async (request, { session }) => {
  const parsed = shiftScheduleSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const result = await withTenant(session.tid, async (tx) => {
      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      const validKeys = new Set(parseSchedule(tenant?.config).shifts.map((s) => s.key))

      const wantedProviderIds = [...new Set(body.assignments.map((a) => a.providerId))]
      if (wantedProviderIds.length) {
        // فقط پزشک: هم وجود، هم نوع، هم عضویت در همین مستأجر (`RLS` روی این کوئری)
        const doctors = await tx
          .select({ id: providers.id })
          .from(providers)
          .where(and(inArray(providers.id, wantedProviderIds), eq(providers.type, ROSTER_PROVIDER_TYPE)))
        if (doctors.length !== wantedProviderIds.length)
          throw new HttpError(400, "فقط پزشک‌ها برنامهٔ شیفت دارند")
      }
      for (const a of body.assignments) {
        if (!validKeys.has(a.shiftKey as never)) throw new HttpError(400, "شیفت نامعتبر است")
      }

      const before = await tx.select().from(assignments)
      await tx.delete(assignments)
      if (body.assignments.length) {
        await tx.insert(assignments).values(
          body.assignments.map((a) => ({
            tenantId: session.tid,
            providerId: a.providerId,
            weekday: a.weekday,
            shiftKey: a.shiftKey,
          })),
        )
      }

      await logAudit(tx, session, {
        action: "update",
        entity: "shift_schedule",
        entityId: session.tid,
        diff: { before: before.length, after: body.assignments.length, assignments: body.assignments },
      })
      return { count: body.assignments.length }
    })
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
},
// برنامهٔ کاری پزشک‌ها را مدیریت و منشی می‌چینند
["management", "secretary"])
