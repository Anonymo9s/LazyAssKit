// جزئیات یک سرنخ بعلاوهٔ دفترِ پیگیری‌اش، و تغییر وضعیت و صاحب و سررسید تماس.
import { asc, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { storablePhone } from "@/lib/digits"
import { assertLeadRefs, LEAD_STATUS_LABEL, leadColumns, MARKETING_ROLES } from "@/lib/marketing"
import { leadPatchSchema } from "@/lib/schemas"

const leads = schema.leads
const campaigns = schema.campaigns
const services = schema.serviceCatalog
const users = schema.users
const events = schema.leadEvents

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const data = await withTenant(session.tid, async (tx) => {
      const [lead] = await tx
        .select(leadColumns)
        .from(leads)
        .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
        .leftJoin(services, eq(services.id, leads.serviceId))
        .leftJoin(users, eq(users.id, leads.ownerUserId))
        .where(eq(leads.id, id))
        .limit(1)
      if (!lead) return null
      // دفترِ پیگیری فقط افزودنی است، پس ترتیب صعودی همان ترتیب رخ‌دادن است
      const ledger = await tx
        .select({
          id: events.id,
          kind: events.kind,
          note: events.note,
          createdBy: events.createdBy,
          createdByName: users.name,
          createdAt: events.createdAt,
        })
        .from(events)
        .leftJoin(users, eq(users.id, events.createdBy))
        .where(eq(events.leadId, id))
        .orderBy(asc(events.createdAt), asc(events.id))
      return { ...lead, events: ledger }
    })

    if (!data) return jsonError(404, "سرنخ پیدا نشد")
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const parsed = leadPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(leads).where(eq(leads.id, id)).limit(1)
        if (!current) throw new HttpError(404, "سرنخ پیدا نشد")
        /**
         * سرنخِ تبدیل‌شده بیمار دارد و **قفلِ انتساب** است.
         *
         * چکِ اولیه فقط `status` را می‌گرفت و همین کافی نبود: کل انتساب درآمد از
         * زنجیرهٔ `service_records` به `patients` به `converted_patient_id` به
         * `campaigns` می‌آید، پس یک `PATCH` که فقط `campaignId` دارد درآمدِ
         * **محقق‌شده** را از یک کمپین به کمپین دیگر می‌برد و `ROI` هر دو را
         * دروغ می‌کند (یافتهٔ بازبینی امنیتی). `nextFollowUpAt` و `lostReason` هم
         * که `convert` عمداً پاک کرده بود از همان در برمی‌گشتند.
         *
         * نام و تلفن و صاحب هنوز ویرایش می‌شوند — آن‌ها به هیچ عددی وصل نیستند.
         */
        if (current.convertedPatientId) {
          const locked = (["status", "campaignId", "serviceId", "nextFollowUpAt", "lostReason"] as const).filter(
            (key) => body[key] !== undefined,
          )
          if (locked.length) {
            throw new HttpError(400, "سرنخِ تبدیل‌شده دیگر کمپین و وضعیت و سررسیدش عوض نمی‌شود")
          }
        }
        await assertLeadRefs(tx, body)

        // `phone` و `nextFollowUpAt` رشته‌اند و ستون‌هایشان نیستند؛ بیرون‌کشیدنشان
        // از `spread` لازم است وگرنه نوعِ رشته تا `set` می‌رسد
        const { phone, nextFollowUpAt, ...rest } = body
        const patch = {
          ...rest,
          ...(phone !== undefined ? { phone: phone ? storablePhone(phone) : null } : {}),
          ...(nextFollowUpAt !== undefined
            ? { nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null }
            : {}),
          // دلیلِ ازدست‌رفتن روی سرنخی که دوباره باز شده، حرفِ کهنه است
          ...(body.status && body.status !== "lost" ? { lostReason: null } : {}),
        }

        const [updated] = await tx
          .update(leads)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(leads.id, id))
          .returning()

        // تغییر وضعیت در دفترِ پیگیری هم می‌نشیند، وگرنه «چه کسی کِی چه کرد»
        // فقط در `audit_logs` می‌ماند که کارشناس فروش نمی‌بیندش
        if (body.status && body.status !== current.status) {
          await tx.insert(events).values({
            tenantId: session.tid,
            leadId: id,
            kind: "status",
            note: body.lostReason ?? `وضعیت به «${LEAD_STATUS_LABEL[body.status]}» رفت`,
            createdBy: session.uid ?? null,
          })
        }

        await logAudit(tx, session, {
          action: "update",
          entity: "lead",
          entityId: id,
          diff: diffOf(current, patch),
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  [...MARKETING_ROLES],
)
