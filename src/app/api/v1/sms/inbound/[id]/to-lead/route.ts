// پاسخ پیامکی به سرنخ (v1.49) — «ساخت سرنخ» زیر هر پاسخِ خورده به کمپین.
//
// عمداً **دکمه است، نه خودکار**: فهرست سرنخ مالِ فروش است (تصمیم مالک
// ۲۰۲۶-۰۸-۱۵) و سرنخِ خودکارِ زباله، شاخص‌های قیف را مسموم می‌کند.
//
// همان گاردهای ورودِ گروهی (`v1.24`) اینجا هم می‌آیند و دلیلشان همان است:
// شماره‌ای که از قبل بیمار است نباید دوباره سرنخ شود (نرخ تبدیل تورم می‌گیرد)،
// و شماره‌ای که سرنخِ **باز** دارد نباید ردیف دوم بسازد.
import { and, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { LEAD_NO_NAME, MARKETING_ROLES, OPEN_LEAD_STATUS } from "@/lib/marketing"

const inbound = schema.smsInbound
const leads = schema.leads
const patients = schema.patients

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const result = await withTenant(session.tid, async (tx) => {
      const [row] = await tx
        .select({
          id: inbound.id,
          fromPhone: inbound.fromPhone,
          body: inbound.body,
          receivedAt: inbound.receivedAt,
          campaignId: inbound.matchedCampaignId,
          leadId: inbound.leadId,
        })
        .from(inbound)
        .where(eq(inbound.id, id))
        .limit(1)
      if (!row) return { error: "پاسخ پیدا نشد" as const, status: 404 }
      if (row.leadId) return { error: "برای این پاسخ سرنخ ساخته شده" as const, status: 409 }

      const [patient] = await tx
        .select({ id: patients.id })
        .from(patients)
        .where(eq(patients.phone, row.fromPhone))
        .limit(1)
      if (patient) return { error: "این شماره از قبل بیمار است" as const, status: 409 }

      // سرنخِ **باز**، نه هر سرنخی: شماره‌ای که پارسال سرد شده حق شانس دوم
      // دارد. اگر باز بود، پاسخ به همان می‌چسبد نه ردیف تازه.
      const [open] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.phone, row.fromPhone), inArray(leads.status, [...OPEN_LEAD_STATUS])))
        .limit(1)

      let leadId = open?.id ?? null
      let merged = Boolean(open)
      if (!leadId) {
        const [created] = await tx
          .insert(leads)
          .values({
            tenantId: session.tid,
            name: LEAD_NO_NAME,
            phone: row.fromPhone,
            // این منبع فقط از همین‌جا نوشته می‌شود — `leadBulkSchema` عمداً
            // اجازهٔ انتخاب دستی‌اش را نمی‌دهد
            source: "sms",
            campaignId: row.campaignId,
          })
          .returning({ id: leads.id })
        leadId = created.id
        merged = false
      }

      // متنِ خودِ پاسخ در دفترِ پیگیری می‌نشیند تا فروش بداند طرف چه فرستاده
      await tx.insert(schema.leadEvents).values({
        tenantId: session.tid,
        leadId,
        kind: "sms",
        note: `پاسخ پیامکی: ${row.body}`,
        createdBy: session.uid ?? null,
      })

      await tx.update(inbound).set({ leadId, updatedAt: new Date() }).where(eq(inbound.id, id))

      await logAudit(tx, session, {
        action: "create",
        entity: "lead",
        entityId: leadId,
        diff: { from: "sms_inbound", inboundId: id, merged },
      })
      return { leadId, merged, error: null, status: 200 }
    })

    if (result.error) return jsonError(result.status, result.error)
    return NextResponse.json({ leadId: result.leadId, merged: result.merged })
  },
  [...MARKETING_ROLES],
)
