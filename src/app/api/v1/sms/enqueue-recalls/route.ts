// صف‌کردن پیامک پیگیری (v1.43) — خواهرِ `enqueue-reminders`.
//
// کدام پیگیری‌ها: وضعیت اصلی باز/موکول، بیمارشان شماره دارد، و سررسیدشان تا
// `RECALL_LEAD_DAYS` روز آینده است — همان پنجره‌ای که فهرست پیگیری روی میز
// منشی می‌آورد. زودتر از آن، پیامک بی‌موقع است.
//
// ایندکس یکتای `(recall_id)` صف‌کردنِ دوباره را بی‌اثر می‌کند
// (`onConflictDoNothing`)، پس وظیفهٔ روزانه را می‌شود هر چند بار اجرا کرد.
// ارسال جداست: `POST /sms/send-queued`.
import { and, asc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalali } from "@/lib/date"
import { OPEN_RECALL_STATES, RECALL_LEAD_DAYS, type RecallKind } from "@/lib/recall"
import { clinicOwnsClientsOwnLineHidden } from "@/lib/recall-query"
import { recallBody, serviceLineOf, smsBrandName } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import { renderSmsTemplate, smsTemplatesOf, type SmsTemplateKey } from "@/lib/sms-templates"

const recalls = schema.recalls
const patients = schema.patients

export const POST = withAuth(
  async (request, { session }) => {
    // پنجرهٔ پیش‌فرض همان `RECALL_LEAD_DAYS`؛ `?days=` برای اجرای دستیِ بازتر
    const raw = new URL(request.url).searchParams.get("days")
    const days = raw && Number.isFinite(Number(raw)) ? Math.min(Math.max(Number(raw), 0), 60) : RECALL_LEAD_DAYS
    const horizon = new Date(Date.now() + days * 86_400_000)

    const result = await withTenant(session.tid, async (tx) => {
      const [tenant] = await tx
        .select({ name: schema.tenants.name, config: schema.tenants.config })
        .from(schema.tenants)
        .limit(1)
      if (!isAutoSmsEnabled(tenant?.config, "recall")) {
        return { queued: 0, candidates: 0, disabled: true as const }
      }
      const serviceLine = serviceLineOf(tenant?.config)
      const templates = smsTemplatesOf(tenant?.config)

      const rows = await tx
        .select({
          id: recalls.id,
          kind: recalls.kind,
          dueDate: recalls.dueDate,
          patientName: patients.name,
          patientPhone: patients.phone,
        })
        .from(recalls)
        .innerJoin(patients, eq(patients.id, recalls.patientId))
        .where(
          and(
            lt(recalls.dueDate, horizon),
            inArray(recalls.state, [...OPEN_RECALL_STATES]),
            isNotNull(patients.phone),
            // Own-line ownsClients work stays off clinic SMS + secretary desk
            clinicOwnsClientsOwnLineHidden(),
          ),
        )
        .orderBy(asc(recalls.dueDate), recalls.id)

      if (!rows.length) return { queued: 0, candidates: 0 }

      const inserted = await tx
        .insert(schema.smsOutbox)
        .values(
          rows.map((r) =>
            smsOutboxValues({
              tenantId: session.tid,
              kind: "recall" as const,
              toPhone: r.patientPhone as string,
              body: (() => {
                const kind = r.kind as RecallKind
                const key = kind as SmsTemplateKey
                return (
                  renderSmsTemplate(templates[key] ?? templates.repeat, {
                    name: r.patientName,
                    clinic: smsBrandName(tenant?.name),
                    date: formatJalali(r.dueDate),
                  }) ||
                  recallBody({
                    clinicName: smsBrandName(tenant?.name),
                    patientName: r.patientName,
                    kind,
                    dueDate: r.dueDate,
                  })
                )
              })(),
              // خطِ خدماتیِ تنظیمات، نه `SMS_SENDER` محیط (v1.50)
              lineNumber: serviceLine,
              recallId: r.id,
              createdBy: session.uid,
            }),
          ),
        )
        // صف‌شدهٔ قبلی سرِ جایش می‌ماند — اجرای دوباره یعنی «جاافتاده‌ها»
        .onConflictDoNothing({
          target: schema.smsOutbox.recallId,
          // شرطِ ایندکسِ جزئی — بدون آن پستگرس هدفِ conflict را پیدا نمی‌کند
          where: sql`recall_id is not null`,
        })
        .returning({ id: schema.smsOutbox.id })

      if (inserted.length) {
        await logAudit(tx, session, {
          action: "create",
          entity: "sms_outbox",
          entityId: inserted[0].id,
          diff: { kind: "recall", days, queued: inserted.length },
        })
      }
      return { queued: inserted.length, candidates: rows.length }
    })

    return NextResponse.json(result)
  },
// ⚠️ `sms_cron` عمداً برداشته شد (v1.50، تصمیم مالک ۲۰۲۶-۰۸-۲۵). هیچ زمان‌بندی
// نباید پیامک صف کند یا بفرستد — همه‌اش از صفحهٔ پیگیری و با تأیید آدم.
  ["management", "secretary"],
)
