import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"
import { logAudit } from "@/lib/audit"
import { periodWindow } from "@/lib/settlement"

/** بازکردن دوره بسته: ردیف‌های قطعی حذف و رویداد ممیزی می‌شود — GET دوباره زنده محاسبه می‌کند */
export const POST = withAuth<{ params: Promise<{ period: string }> }>(async (request, { params, session }) => {
  // تغییرِ مستقیمِ پولِ تسویه کارِ مدیرِ انسانی است، نه توکنِ `baryon` (فاز ۲)
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
  const { period } = await params
  if (!periodWindow(period)) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")

  try {
    const removed = await withTenant(session.tid, async (tx) => {
      // همان قفلِ `close` و `assertPeriodsOpen` (فاز ۲): بدون آن، بازکردن
      // می‌توانست وسطِ یک بستن یا یک نوشتنِ مالیِ هم‌زمان بنشیند
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${session.tid + ":" + period}))`)
      const rows = await tx
        .delete(schema.settlements)
        .where(eq(schema.settlements.period, period))
        .returning()
      if (!rows.length) throw new HttpError(404, "این دوره بسته نشده است")
      await logAudit(tx, session, {
        action: "delete",
        entity: "settlement",
        entityId: null,
        // ردیف‌های حذف‌شده کامل در ممیزی می‌مانند — بازگشایی نباید ردی پاک کند
        diff: { period, rows },
      })
      return rows.length
    })
    return NextResponse.json({ period, status: "draft", removed })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management"])
