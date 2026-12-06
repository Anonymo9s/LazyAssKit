// لغو دوره و استرداد (فاز ۶).
//
// دورهٔ لغوشده جلسهٔ تازه و قسطِ تازه نمی‌گیرد و بدهی‌اش صفر می‌شود. جلسه‌های
// انجام‌شده و درآمدِ جلسه‌به‌جلسه‌شان (تسویه) دست نمی‌خورند. پولِ برگشتی یک
// ردیفِ `refund` در دفتر دریافتی دوره است و در صندوقِ همان روز کم می‌شود.
//
// سقف استرداد پولِ واقعاً گرفته‌شده است. پیشنهادِ «گرفته‌شده منهای ارزش جلسه‌های
// انجام‌شده» فقط در رابط حساب می‌شود؛ تصمیم نهایی با مدیر است.
import { and, count, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { assertPeriodsOpen } from "@/lib/settlement-db"
import { lockCashDay } from "@/lib/cash-day"
import { tehranIsoDate } from "@/lib/date"
import { logAudit } from "@/lib/audit"
import { isHumanManager } from "@/lib/session"

const patientPackages = schema.patientPackages

const bodySchema = z
  .object({
    reason: z.string().trim().min(1, { error: "دلیل لغو را بنویسید" }).max(300),
    refundAmount: z.int().min(0).max(100_000_000_000).default(0),
    // پولِ واقعی برمی‌گردد — چک و نسیه جابه‌جاییِ پول نیستند
    method: z.enum(["cash", "pos", "transfer"], { error: "روش استرداد نقد، کارت یا انتقال است" }).optional(),
  })
  .refine((b) => b.refundAmount === 0 || Boolean(b.method), {
    path: ["method"],
    error: "روش استرداد را انتخاب کنید",
  })

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    // پول از صندوق بیرون می‌رود — فقط مدیرِ انسانی، همان قاعدهٔ استردادِ صندوق
    if (!isHumanManager(session)) return jsonError(403, "لغو و استرداد دوره فقط با حساب مدیر انجام می‌شود")
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        // ردیفِ استرداد ورودیِ صندوقِ امروز و تسویهٔ ماهِ دریافت است (v1.99): قفلِ روز و
        // گاردِ دوره پیش از قفلِ ردیف — همان ترتیبِ `POST /payments`
        if (body.refundAmount > 0) {
          const now = new Date()
          await lockCashDay(tx, session.tid, tehranIsoDate(now), true)
          await assertPeriodsOpen(tx, now, now)
        }
        const [current] = await tx
          .select()
          .from(patientPackages)
          .where(eq(patientPackages.id, id))
          .limit(1)
          .for("update")
        if (!current) throw new HttpError(404, "دوره پیدا نشد")
        if (current.canceledAt) throw new HttpError(409, "این دوره قبلاً لغو شده است")
        // سقف از **دفتر** می‌آید نه کشِ `paid_amount`: آن کش قسطِ چک و نسیه را هم
        // دارد، و استردادِ نقدیِ پولی که هرگز نیامده کشوی صندوق را کم می‌کرد
        const [ledger] = await tx
          .select({
            cash: sql<string>`coalesce(sum(${schema.packagePayments.amount}) filter (where ${schema.packagePayments.kind} = 'payment' and ${schema.packagePayments.method} not in ('cheque', 'credit')), 0)`,
          })
          .from(schema.packagePayments)
          .where(eq(schema.packagePayments.patientPackageId, id))
        if (body.refundAmount > Math.min(Number(ledger?.cash ?? 0), current.paidAmount))
          throw new HttpError(400, "مبلغ استرداد از پولِ نقدیِ گرفته‌شده برای این دوره بیشتر است")

        const [used] = await tx
          .select({ n: count() })
          .from(schema.serviceRecords)
          .where(eq(schema.serviceRecords.patientPackageId, id))

        const [updated] = await tx
          .update(patientPackages)
          .set({
            canceledAt: new Date(),
            canceledBy: session.uid,
            cancelReason: body.reason,
            paidAmount: current.paidAmount - body.refundAmount,
            updatedAt: new Date(),
          })
          .where(and(eq(patientPackages.id, id)))
          .returning()
        if (body.refundAmount > 0) {
          const [refundRow] = await tx
            .insert(schema.packagePayments)
            .values({
              tenantId: session.tid,
              patientPackageId: id,
              kind: "refund",
              amount: body.refundAmount,
              method: body.method!,
              note: body.reason,
              createdBy: session.uid,
            })
            .returning({ id: schema.packagePayments.id })
          // ص6: dual-write cancel refund only when cashModuleConnect ON (OFF = master parity)
          const { isCashModuleConnect } = await import("@/lib/cash-module-connect")
          const [tenant] = await tx
            .select({ config: schema.tenants.config })
            .from(schema.tenants)
            .limit(1)
          if (isCashModuleConnect(tenant?.config)) {
            const { dualWritePackagePaymentLedger } = await import("@/lib/cash-ledger-write")
            await dualWritePackagePaymentLedger(tx, {
              tenantId: session.tid,
              packagePaymentId: refundRow!.id,
              patientPackageId: id,
              businessDay: tehranIsoDate(new Date()),
              kind: "refund",
              method: body.method! as "cash" | "pos" | "transfer",
              amount: body.refundAmount,
              note: body.reason,
              createdBy: session.uid,
            })
          }
        }
        await logAudit(tx, session, {
          action: "cancel",
          entity: "patient_package",
          entityId: id,
          diff: {
            reason: body.reason,
            refundAmount: body.refundAmount,
            method: body.method ?? null,
            paidAmount: [current.paidAmount, updated.paidAmount],
            sessionsUsed: used?.n ?? 0,
          },
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)
