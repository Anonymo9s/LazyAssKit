// تنظیمات کلینیک — تنها مسیر نوشتن روی `tenants.config`.
//
// تا امروز این ستون فقط با `SQL` خام عوض می‌شد: ساعت شیفت، روزهای تعطیل و
// تاریخ‌های تعطیلی همه آن‌جا می‌نشینند و هیچ مسیر `API` به آن دست نمی‌زد.
//
// چرا `adminDb` برای نوشتن و نه `withTenant`: جدول `tenants` فقط پالیسی
// `tenants_self_select` دارد (و `FORCE ROW LEVEL SECURITY` در `migration 0002`)،
// پس `UPDATE` با نقش اپ **بی‌صدا صفر ردیف** می‌گرفت و فرم «ذخیره شد» می‌گفت.
// همان الگوی بازنشانی رمز: `RLS` دور زده می‌شود، پس قید مستأجر صریح در
// `WHERE` می‌نشیند.
import { and, eq, notInArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { adminDb, schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { tenantSettingsSchema } from "@/lib/schemas"
import { parseSchedule } from "@/lib/shifts"

const tenants = schema.tenants

/** شکل پاسخ `GET` و بدنهٔ `PATCH` یکی است تا فرم چیزی را نگاشت نکند */
function settingsOf(config: unknown) {
  const schedule = parseSchedule(config)
  const raw = (config ?? {}) as Record<string, unknown>
  return {
    ...schedule,
    magazineBaseUrl: typeof raw.magazine_base_url === "string" ? raw.magazine_base_url : "",
  }
}

export const GET = withAuth(async (_request, { session }) => {
  const result = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    return settingsOf(tenant?.config)
  })
  return NextResponse.json(result)
}, ["management"])

/**
 * جایگزینی کاملِ بخش‌های شناخته‌شده. کلیدهای ناشناختهٔ `config` دست نمی‌خورند —
 * این مسیر مالکِ کلِ ستون نیست، فقط مالکِ فیلدهایی است که می‌شناسد.
 */
export const PATCH = withAuth(async (request, { session }) => {
  const parsed = tenantSettingsSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  const updated = await adminDb.transaction(async (tx) => {
    const [row] = await tx
      .select({ config: tenants.config })
      .from(tenants)
      .where(eq(tenants.id, session.tid))
      .limit(1)
    if (!row) return null

    // کلیدهای ذخیره‌شده `snake_case`اند — `parseSchedule` همین‌ها را می‌خواند
    const config = {
      ...((row.config ?? {}) as Record<string, unknown>),
      shifts: body.shifts,
      closed_weekdays: body.closedWeekdays,
      closed_dates: body.closedDates,
      load: body.load,
      magazine_base_url: body.magazineBaseUrl,
    }
    await tx
      .update(tenants)
      .set({ config, updatedAt: new Date() })
      .where(eq(tenants.id, session.tid))

    // عوض‌کردن یا حذفِ کلیدِ یک شیفت، ردیف‌های `shift_assignments`ِ آن کلید را
    // یتیم می‌کرد: نه در شبکهٔ برنامه دیده می‌شدند (کلیدشان دیگر شیفت نبود) نه
    // پاک می‌شدند، و برگرداندنِ همان کلید ناگهان برنامهٔ قدیمی را زنده می‌کرد.
    // پاک‌سازی همین‌جاست چون همین `UPDATE` است که کلیدها را عوض می‌کند.
    // ⚠️ `adminDb` است و `RLS` را دور می‌زند — قید مستأجر صریح در `WHERE`.
    // ⚠️ `notInArray(col, [])` شرطِ همیشه‌درست می‌سازد و **کل** برنامهٔ شیفت را
    // می‌بَرد. الان `tenantSettingsSchema` با `min(1)` جلویش را گرفته، ولی آن
    // قید در فایل دیگری است — گارد کنارِ خودِ دستور می‌ماند
    const keys = body.shifts.map((s) => s.key)
    if (keys.length === 0) throw new Error("shifts خالی — پاک‌سازی شیفت متوقف شد")
    const orphans = await tx
      .delete(schema.shiftAssignments)
      .where(
        and(
          eq(schema.shiftAssignments.tenantId, session.tid),
          notInArray(schema.shiftAssignments.shiftKey, keys),
        ),
      )
      .returning({ id: schema.shiftAssignments.id })

    await logAudit(tx, session, {
      action: "update",
      entity: "tenant_settings",
      entityId: session.tid,
      diff: {
        shifts: body.shifts.length,
        closedWeekdays: body.closedWeekdays,
        closedDates: body.closedDates.length,
        load: body.load,
        // نشانیِ مجله مقصدِ لینک‌های پیامکی است — تغییرش باید رد بگذارد (فاز ۵)
        magazineBaseUrl: [
          ((row.config ?? {}) as Record<string, unknown>).magazine_base_url ?? null,
          body.magazineBaseUrl ?? null,
        ],
        removedAssignments: orphans.length,
      },
    })
    // شمارِ خانه‌های پاک‌شده به فرم می‌رود تا کاربر بداند عوض‌کردنِ کلید چه چیزی
    // را برد — `zod` این کلید را در `PATCH` بعدی خودش دور می‌ریزد
    return { ...settingsOf(config), removedAssignments: orphans.length }
  })

  if (!updated) return jsonError(404, "کلینیک پیدا نشد")
  return NextResponse.json(updated)
}, ["management"])
