import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isUniqueViolation } from "@/lib/patient-code"
import { emptyExempt, periodWindow } from "@/lib/settlement"
import { computePeriod, unconfirmedIn } from "@/lib/settlement-db"
import { isHumanManager } from "@/lib/session"

/** بستن دوره: محاسبه همان لحظه و ثبت قطعی — دوباره‌بستن یا دوره ناتمام 409/400 */
export const POST = withAuth<{ params: Promise<{ period: string }> }>(async (request, { params, session }) => {
  const { period } = await params
  const window = periodWindow(period)
  if (!window) return jsonError(400, "دوره نامعتبر است — قالب: 1405-05")
  // بستنِ دوره تعهدِ مالیِ قطعی است — کارِ مدیرِ انسانی، نه توکنِ `baryon`
  if (!isHumanManager(session)) return jsonError(403, "بستن دوره فقط با حساب مدیر انجام می‌شود")
  if (window.to.getTime() > Date.now())
    return jsonError(400, "دوره هنوز تمام نشده — پس از پایان ماه ببندید")

  try {
    const rows = await withTenant(session.tid, async (tx) => {
      // for update روی مجموعه خالی هیچ قفلی نمی‌گیرد — قفل مشاوره‌ای per-tenant-دوره
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${session.tid + ":" + period}))`)
      const existing = await tx
        .select({ id: schema.settlements.id })
        .from(schema.settlements)
        .where(eq(schema.settlements.period, period))
        .limit(1)
      if (existing.length) throw new HttpError(409, "این دوره قبلاً بسته شده است")

      const unconfirmed = await unconfirmedIn(tx, window.from, window.to)
      if (unconfirmed)
        throw new HttpError(
          409,
          `${unconfirmed} خدمت تأییدنشده در این دوره هست — اول از «در انتظار تأیید» تأییدشان کنید`,
        )
      const computed = await computePeriod(tx, window.from, window.to)
      // ارائه‌دهنده‌ای که فقط تعدیل دارد ردیفِ صفر می‌گیرد (فاز ۲): «بسته» از
      // وجودِ ردیف‌های `settlements` خوانده می‌شود، پس ماهی که فقط تعدیل داشت
      // هرگز بسته نمی‌شد و تعدیلش هم در ماه بسته دیده نمی‌شد
      const adjusted = await tx
        .selectDistinct({ providerId: schema.settlementAdjustments.providerId })
        .from(schema.settlementAdjustments)
        .where(eq(schema.settlementAdjustments.period, period))
      for (const a of adjusted)
        if (!computed.some((c) => c.providerId === a.providerId))
          computed.push({
            providerId: a.providerId,
            gross: 0,
            consumableCost: 0,
            clinicShare: 0,
            clinicNetAfterMaterials: 0,
            providerShare: 0,
            referralCommission: 0,
            detail: {
              lines: [],
              exempt: emptyExempt(),
              noContractRecordIds: [],
              noContractCount: 0,
            },
          })
      if (!computed.length) throw new HttpError(400, "در این دوره چیزی برای تسویه نیست")

      const inserted = await tx
        .insert(schema.settlements)
        .values(
          computed.map((s) => ({
            tenantId: session.tid,
            providerId: s.providerId,
            period,
            gross: s.gross,
            consumableCost: s.consumableCost,
            clinicShare: s.clinicShare,
            providerShare: s.providerShare,
            referralCommission: s.referralCommission,
            status: "closed" as const,
            detail: s.detail,
          })),
        )
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "settlement",
        entityId: null,
        diff: {
          period,
          settlementIds: inserted.map((r) => r.id),
          totals: inserted.map((r) => ({
            providerId: r.providerId,
            gross: r.gross,
            providerShare: r.providerShare,
            clinicShare: r.clinicShare,
          })),
        },
      })
      return inserted
    })
    return NextResponse.json({ period, status: "closed", rows }, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    if (isUniqueViolation(error)) return jsonError(409, "این دوره قبلاً بسته شده است")
    throw error
  }
}, ["management"])
