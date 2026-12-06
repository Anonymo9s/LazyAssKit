import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isUniqueViolation } from "@/lib/patient-code"
import { lineCreateSchema } from "@/lib/schemas"

const lines = schema.serviceLines

/**
 * لاین‌ها برای پرکردن فیلترها و فرم‌ها لازم‌اند — همه نقش‌ها می‌خوانند.
 *
 * پیش‌فرض فقط لاین فعال است. `?all=1` بایگانی‌شده‌ها را هم می‌آورد و لازمِ هر
 * صفحه‌ای است که **نام** لاینِ یک ردیف قدیمی را از همین فهرست درمی‌آورد —
 * بدون آن، لاینِ بایگانی‌شده در پروندهٔ بیمار «—» می‌شد.
 */
export const GET = withAuth(async (request, { session }) => {
  const all = new URL(request.url).searchParams.get("all") === "1"
  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: lines.id,
        code: lines.code,
        name: lines.name,
        // فرم ساخت بیمار فقط لاین‌های مالک را نشان می‌دهد
        ownsClients: lines.ownsClients,
        active: lines.active,
      })
      .from(lines)
      .where(all ? undefined : eq(lines.active, true))
      .orderBy(lines.code),
  )
  return NextResponse.json(rows)
})

/**
 * ساخت لاین تازه (تصمیم مالک ۲۰۲۶-۰۸-۱۸). تا امروز فقط ویرایش ممکن بود و
 * لاین‌ها از `seed` می‌آمدند، پس کلینیک نمی‌توانست بخش تازه‌ای باز کند.
 *
 * `code` یک **حرف** است و پیشوند کد پروندهٔ بیمارانِ آن لاین می‌شود
 * (`nextPatientCode`). بعد از ساخت عوض نمی‌شود چون روی کدهای صادرشده نشسته —
 * همان قاعدهٔ `patients.code`.
 */
export const POST = withAuth(async (request, { session }) => {
  const parsed = lineCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [created] = await tx
        .insert(lines)
        .values({
          tenantId: session.tid,
          code: parsed.data.code,
          name: parsed.data.name,
          ownsClients: parsed.data.ownsClients ?? false,
          recallsEnabled: parsed.data.recallsEnabled ?? true,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "service_line",
        entityId: created.id,
        diff: parsed.data,
      })
      return created
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    // `service_lines_tenant_code` — حرفِ تکراری یعنی دو لاین با یک پیشوندِ کد
    if (isUniqueViolation(error)) return jsonError(409, "این حرف قبلاً برای لاین دیگری ثبت شده است")
    throw error
  }
}, ["management"])
