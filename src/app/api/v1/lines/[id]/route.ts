import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { serviceLinePatchSchema } from "@/lib/schemas"
import { isHumanManager } from "@/lib/session"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"

const lines = schema.serviceLines

/** حرفِ لاین در کدِ پرونده‌های صادرشده نشسته — عوض‌کردنش تاریخچه را دروغ می‌کرد */
const IMMUTABLE = ["code"] as const

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const body = await request.json().catch(() => null)
    if (body && typeof body === "object" && IMMUTABLE.some((k) => k in body)) {
      return jsonError(400, "حرف کد لاین پس از ساخت قابل تغییر نیست")
    }

    const parsed = serviceLinePatchSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(lines).where(eq(lines.id, id)).limit(1).for("update")
        if (!current) throw new HttpError(404, "لاین پیدا نشد")
        // `owns_clients` ورودیِ تسویه است (قاعدهٔ صددرصدِ لاینِ بی‌قرارداد)، پس
        // عوض‌کردنش دورهٔ بسته‌ای را که رکوردی از این لاین دارد بی‌صدا تغییر می‌داد
        if (parsed.data.ownsClients !== undefined && parsed.data.ownsClients !== current.ownsClients) {
          // همان اثرِ پولیِ قرارداد را دارد، پس همان قاعده: فقط مدیرِ انسانی
          if (!isHumanManager(session))
            throw new HttpError(403, "این تغییر مالی فقط با حساب مدیر انجام می‌شود")
          await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.lineId, id))
        }

        const [updated] = await tx
          .update(lines)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(lines.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "service_line",
          entityId: id,
          diff: diffOf(current, parsed.data),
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
