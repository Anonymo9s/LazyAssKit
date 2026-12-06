// ایمپورت دسته‌ای بانک مخاطبان (`v1.54`) — تنها راهِ رساندن ۶۳۹ هزار ردیف به
// `production`.
//
// چرا مسیر `API` و نه اتصال مستقیم: دیتابیس `clinic-db` شبکهٔ عمومی ندارد
// و مالک نخواست موقتاً روشنش کند (تصمیم ۲۰۲۶-۰۸-۲۶). راه `git` هم رد شد —
// نام و شمارهٔ ۶۳۹ هزار نفر در تاریخچهٔ مخزن برگشت‌ناپذیر است.
//
// ایدمپوتنت: یکتاییِ `(tenant, mobile)` بعلاوهٔ `ON CONFLICT DO NOTHING`. پس
// اجرای دوباره — یا ادامه بعد از قطعیِ وسطِ کار — فقط شماره‌های تازه را
// می‌نویسد و همین اجازه می‌دهد فرستنده بدون ترس دوباره بفرستد.
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { marketingContactImportSchema } from "@/lib/schemas"

export const POST = withAuth(async (request, { session }) => {
  const parsed = marketingContactImportSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return jsonError(400, issue ? `${issue.path.join(".")}: ${issue.message}` : "ورودی نامعتبر است")
  }
  const { rows } = parsed.data

  const inserted = await withTenant(session.tid, async (tx) => {
    const written = await tx
      .insert(schema.marketingContacts)
      .values(
        rows.map((row) => ({
          tenantId: session.tid,
          mobile: row.mobile,
          fullName: row.fullName ?? null,
          gender: row.gender,
          ageBand: row.ageBand,
          zone: row.zone,
          region: row.region ?? null,
        })),
      )
      .onConflictDoNothing({
        target: [schema.marketingContacts.tenantId, schema.marketingContacts.mobile],
      })
      .returning({ id: schema.marketingContacts.id })

    // فقط شمار در حسابرسی — نه شماره، نه نام. ورودِ انبوهِ دادهٔ شخصی باید ردّ
    // خودش را بگذارد، ولی ردّش نباید نسخهٔ دومی از همان داده باشد
    await logAudit(tx, session, {
      action: "create",
      entity: "marketing_contact",
      diff: { received: rows.length, inserted: written.length },
    })
    return written.length
  })

  return NextResponse.json({ received: rows.length, inserted })
}, ["management"])
