import { and, eq, isNull, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { dayWindow } from "@/lib/appointment"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { tehranIsoDate } from "@/lib/date"
import { isHumanManager } from "@/lib/session"
import { assertPeriodsOpen } from "@/lib/settlement-db"

const records = schema.serviceRecords

/**
 * تأیید پذیرش روی خدمتِ ثبت‌شدهٔ پزشک (v1.15، تصمیم مالک ۲۰۲۶-۰۸-۱۰).
 *
 * تا تأیید نشود `visitTotals().settled` هرگز `true` نمی‌شود، پس صندوق نمی‌تواند
 * نوبت را ببندد. مبلغ ولی از اول در جمع می‌آید — پول نامرئی بدتر از پول تأییدنشده.
 * ابطال تأیید عمداً وجود ندارد: مثل `payments`، اصلاح یعنی ردیف تازه.
 */
export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    try {
      const row = await withTenant(session.tid, async (tx) => {
        // خدمتِ روزهای گذشته را **فقط مدیرِ انسانی** تأیید می‌کند (تصمیم مالک
        // ۲۰۲۶-۰۸-۱۱): اگر منشی یک روز فراموش کرد، عقب‌ماندگی خودش می‌ماند و
        // با یک تأیید دیرهنگام پاک نمی‌شود.
        //
        // `isHumanManager` نه `role === "management"`: توکن `baryon` هم نقش
        // مدیریت می‌گیرد، ولی این قاعده نقش نیست، **پاسخ‌گویی** است — و دستیارِ
        // خودکار کسی نیست که مسئولیتِ پاک‌کردنِ عقب‌ماندگی را بپذیرد.
        if (!isHumanManager(session)) {
          const [old] = await tx
            .select({ performedAt: records.performedAt })
            .from(records)
            .where(and(eq(records.id, id), lt(records.performedAt, dayWindow(tehranIsoDate(new Date()))!.from)))
            .limit(1)
          if (old)
            throw new HttpError(
              403,
              "این خدمت مربوط به روزهای گذشته است — تأییدش فقط با مدیریت است",
            )
        }
        // از ۲۰۲۶-۰۹-۲۶ فقط خدمتِ تأییدشده وارد تسویه می‌شود، پس تأیید ورودیِ
        // تسویه را عوض می‌کند و دورهٔ بسته باید جلویش را بگیرد
        const [target] = await tx
          .select({ performedAt: records.performedAt })
          .from(records)
          .where(eq(records.id, id))
          .limit(1)
        if (target) await assertPeriodsOpen(tx, target.performedAt, target.performedAt)
        // شرط `IS NULL` داخل خودِ `UPDATE` است تا دو تأیید هم‌زمان، تأییدکنندهٔ
        // اول را بازنویسی نکنند
        const [updated] = await tx
          .update(records)
          .set({ confirmedAt: new Date(), confirmedBy: session.uid, updatedAt: new Date() })
          .where(and(eq(records.id, id), isNull(records.confirmedAt)))
          .returning()
        if (!updated) {
          const [exists] = await tx
            .select({ id: records.id })
            .from(records)
            .where(eq(records.id, id))
            .limit(1)
          throw exists
            ? new HttpError(409, "این خدمت قبلاً تأیید شده است")
            : new HttpError(404, "خدمت پیدا نشد")
        }
        await logAudit(tx, session, {
          action: "confirm",
          entity: "service_record",
          entityId: id,
          diff: { confirmedAt: updated.confirmedAt, confirmedBy: session.uid },
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary"],
)
