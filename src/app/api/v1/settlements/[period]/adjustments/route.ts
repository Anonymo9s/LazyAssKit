// تعدیل دستی تسویه (تصمیم مالک ۲۰۲۶-۰۸-۱۸) — «۱۰ میلیون به حساب پزشک، مثبت یا منفی».
//
// دفترِ **فقط افزودنی**: ویرایش وجود ندارد و اصلاح یعنی ردیف معکوس. تسویه سندِ
// چانه‌زنی با ارائه‌دهنده است؛ ردیفی که بی‌رد پاک شود، ماه بعد قابل دفاع نیست.
// حذف فقط برای همان روز باز است تا اشتباه تایپی گیر نکند.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"
import { logAudit } from "@/lib/audit"
import { periodWindow } from "@/lib/settlement"
import { assertPeriodsOpen } from "@/lib/settlement-db"

const adjustments = schema.settlementAdjustments

const bodySchema = z.object({
  providerId: z.uuid({ error: "ارائه‌دهنده نامعتبر است" }),
  /** ریالِ صحیح و **غیرصفر**؛ منفی مجاز است چون بدهکارکردن هم لازم می‌شود */
  amount: z
    .number({ error: "مبلغ نامعتبر است" })
    .int({ error: "مبلغ باید عدد صحیح ریالی باشد" })
    .refine((v) => v !== 0, { error: "مبلغ نمی‌تواند صفر باشد" })
    .refine((v) => Math.abs(v) <= 100_000_000_000, { error: "مبلغ بیش از حد بزرگ است" }),
  reason: z.string().trim().min(1, { error: "دلیل تعدیل الزامی است" }).max(300),
})

export const GET = withAuth<{ params: Promise<{ period: string }> }>(
  async (_request, { params, session }) => {
    const { period } = await params
    if (!periodWindow(period)) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")
    const rows = await withTenant(session.tid, (tx) =>
      tx
        .select()
        .from(adjustments)
        .where(eq(adjustments.period, period))
        .orderBy(adjustments.createdAt),
    )
    return NextResponse.json(rows)
  },
  ["management", "sales"],
)

export const POST = withAuth<{ params: Promise<{ period: string }> }>(
  async (request, { params, session }) => {
  // تغییرِ مستقیمِ پولِ تسویه کارِ مدیرِ انسانی است، نه توکنِ `baryon` (فاز ۲)
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
    const { period } = await params
    const window = periodWindow(period)
    if (!window) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")

    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    try {
      const row = await withTenant(session.tid, async (tx) => {
        // همان گاردِ همهٔ ورودی‌های تسویه: دورهٔ بسته دست‌نخورده می‌ماند
        await assertPeriodsOpen(tx, window.from, new Date(window.to.getTime() - 1))
        const [provider] = await tx
          .select({ id: schema.providers.id })
          .from(schema.providers)
          .where(eq(schema.providers.id, parsed.data.providerId))
          .limit(1)
        if (!provider) throw new HttpError(404, "ارائه‌دهنده پیدا نشد")

        const [created] = await tx
          .insert(adjustments)
          .values({
            tenantId: session.tid,
            providerId: parsed.data.providerId,
            period,
            amount: parsed.data.amount,
            reason: parsed.data.reason,
            createdBy: session.uid,
          })
          .returning()
        await logAudit(tx, session, {
          action: "create",
          entity: "settlement_adjustment",
          entityId: created.id,
          diff: { period, amount: parsed.data.amount, reason: parsed.data.reason },
        })
        return created
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)

export const DELETE = withAuth<{ params: Promise<{ period: string }> }>(
  async (request, { params, session }) => {
  // تغییرِ مستقیمِ پولِ تسویه کارِ مدیرِ انسانی است، نه توکنِ `baryon` (فاز ۲)
  if (!isHumanManager(session)) return jsonError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
    const { period } = await params
    const window = periodWindow(period)
    if (!window) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")
    const id = new URL(request.url).searchParams.get("id")
    if (!id || !z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      await withTenant(session.tid, async (tx) => {
        await assertPeriodsOpen(tx, window.from, new Date(window.to.getTime() - 1))
        const [row] = await tx
          .select()
          .from(adjustments)
          .where(and(eq(adjustments.id, id), eq(adjustments.period, period)))
          .limit(1)
        if (!row) throw new HttpError(404, "تعدیل پیدا نشد")
        // فقط ردیفِ همان روز پاک‌شدنی است؛ قدیمی‌تر با ردیفِ معکوس اصلاح شود
        // تا سندِ تسویه بازنویسی نشود
        if (Date.now() - row.createdAt.getTime() > 24 * 3_600_000) {
          throw new HttpError(
            409,
            "تعدیل قدیمی پاک نمی‌شود — برای اصلاح، یک تعدیل با مبلغ معکوس ثبت کنید",
          )
        }
        await tx.delete(adjustments).where(eq(adjustments.id, id))
        await logAudit(tx, session, {
          action: "delete",
          entity: "settlement_adjustment",
          entityId: id,
          diff: { period, amount: row.amount, reason: row.reason },
        })
      })
      return new NextResponse(null, { status: 204 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)
