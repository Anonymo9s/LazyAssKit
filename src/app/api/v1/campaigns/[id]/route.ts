import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { MARKETING_ROLES } from "@/lib/marketing"
import { isUniqueViolation } from "@/lib/patient-code"
import { campaignPatchSchema } from "@/lib/schemas"

const campaigns = schema.campaigns

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const [row] = await withTenant(session.tid, (tx) =>
      tx.select().from(campaigns).where(eq(campaigns.id, id)).limit(1),
    )
    if (!row) return jsonError(404, "کمپین پیدا نشد")
    return NextResponse.json(row, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const parsed = campaignPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).limit(1)
        if (!current) throw new HttpError(404, "کمپین پیدا نشد")

        // تاریخ‌ها رشته می‌آیند و ستونشان `Date` است؛ بیرون‌کشیدنشان از `spread`
        // لازم است وگرنه نوعِ رشته تا `set` می‌رسد
        const { startsAt: startsAtRaw, endsAt: endsAtRaw, ...rest } = body
        const patch = {
          ...rest,
          ...(startsAtRaw !== undefined ? { startsAt: new Date(startsAtRaw) } : {}),
          ...(endsAtRaw !== undefined ? { endsAt: endsAtRaw ? new Date(endsAtRaw) : null } : {}),
        }
        // `zod` فقط وقتی می‌تواند بسنجد که هر دو سرِ بازه در همین درخواست بیایند؛
        // تغییر یک‌طرفه باید با ردیف فعلی سنجیده شود وگرنه `CHECK` پایگاه داده
        // به کاربر خطای خام می‌دهد
        const startsAt = patch.startsAt ?? current.startsAt
        const endsAt = patch.endsAt !== undefined ? patch.endsAt : current.endsAt
        if (endsAt && endsAt.getTime() < startsAt.getTime()) {
          throw new HttpError(400, "پایان کمپین نمی‌تواند پیش از شروع باشد")
        }

        const [updated] = await tx
          .update(campaigns)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(campaigns.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "campaign",
          entityId: id,
          diff: diffOf(current, patch),
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      // drizzle خطای درایور را در `cause` می‌پیچد؛ چکِ تک‌لایه `500` می‌داد
      if (isUniqueViolation(error)) return jsonError(409, "کمپینی با همین نام هست")
      throw error
    }
  },
  [...MARKETING_ROLES],
)
