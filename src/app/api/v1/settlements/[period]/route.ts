import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { periodWindow } from "@/lib/settlement"
import { computePeriod, unconfirmedIn } from "@/lib/settlement-db"

/**
 * تسویه دوره (ماه شمسی مثل `1405-05`).
 * بسته‌شده → همان ردیف‌های قطعی دیتابیس؛ وگرنه محاسبه زنده با وضعیت `draft`.
 */
export const GET = withAuth<{ params: Promise<{ period: string }> }>(async (request, { params, session }) => {
  const { period } = await params
  const window = periodWindow(period)
  if (!window) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")

  const result = await withTenant(session.tid, async (tx) => {
    // تعدیل‌های دستی (۲۰۲۶-۰۸-۱۸) کنارِ ردیف‌ها می‌آیند، نه داخلشان: ردیف
    // نتیجهٔ قرارداد است و تعدیل تصمیمِ انسانی — قاطی‌کردنشان یعنی ماه بعد
    // معلوم نیست کدام عدد از کجا آمده. رابط جمعشان را در «تسویه نهایی» می‌نشاند.
    const manual = await tx
      .select()
      .from(schema.settlementAdjustments)
      .where(eq(schema.settlementAdjustments.period, period))
      .orderBy(schema.settlementAdjustments.createdAt)

    const closed = await tx
      .select()
      .from(schema.settlements)
      .where(and(eq(schema.settlements.period, period), eq(schema.settlements.status, "closed")))
      .orderBy(schema.settlements.providerId)
    if (closed.length) return { period, status: "closed" as const, rows: closed, adjustments: manual }
    const computed = await computePeriod(tx, window.from, window.to)
    const unconfirmed = await unconfirmedIn(tx, window.from, window.to)
    return { period, status: "draft" as const, rows: computed, adjustments: manual, unconfirmed }
  })
  return NextResponse.json(result)
}, ["management", "sales"])
