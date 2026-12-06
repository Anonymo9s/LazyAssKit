// دفترِ پیگیری سرنخ — «چه کسی کِی چه کرد». فقط افزودنی است (`GRANT` جدول هم
// همین را می‌گوید: `SELECT, INSERT`)، پس نه `PATCH` دارد نه `DELETE`.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { LEAD_CONSUME_ROLES } from "@/lib/marketing"
import { leadEventCreateSchema } from "@/lib/schemas"

const leads = schema.leads
const events = schema.leadEvents

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const parsed = leadEventCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [lead] = await tx
          .select({ id: leads.id, status: leads.status })
          .from(leads)
        .where(and(
          eq(leads.id, id),
          session.role === "secretary" ? eq(leads.forReception, true) : undefined,
        ))
        .limit(1)
        .for("update")
        if (!lead) throw new HttpError(404, "سرنخ پیدا نشد")

        // ثبتِ تماس **همان** تماس‌گرفتن است: سرنخی که هنوز `new` مانده باید
        // خودبه‌خود `contacted` شود، وگرنه منشی دکمه را می‌زند و ردیف عیناً
        // همان‌طور می‌ماند و فردا دوباره زنگ می‌زند. فقط از `new` — وضعیت‌های
        // جلوتر عقب نمی‌روند
        if (body.kind === "call" && lead.status === "new") {
          await tx
            .update(leads)
            .set({ status: "contacted", updatedAt: new Date() })
            .where(eq(leads.id, id))
          // مسیر `PATCH` برای هر تغییر وضعیت `audit` می‌نویسد؛ این‌جا هم باید،
          // وگرنه دفترِ «چه کسی کِی چه کرد» یک راهِ نانوشته پیدا می‌کند
          await logAudit(tx, session, {
            action: "update",
            entity: "lead",
            entityId: id,
            diff: { status: ["new", "contacted"] },
          })
        }

        const [inserted] = await tx
          .insert(events)
          .values({
            tenantId: session.tid,
            leadId: id,
            kind: body.kind,
            note: body.note ?? null,
            createdBy: session.uid ?? null,
          })
          .returning()
        await logAudit(tx, session, {
          action: "create",
          entity: "lead_event",
          entityId: inserted.id,
          diff: { leadId: id, ...body },
        })
        return inserted
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  // منشی هم: دکمهٔ «تماس گرفتم» در «پیگیری‌ها» یک رویدادِ `call` می‌نویسد
  [...LEAD_CONSUME_ROLES],
)
