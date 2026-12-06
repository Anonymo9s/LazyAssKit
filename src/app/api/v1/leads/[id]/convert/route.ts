// تبدیل سرنخ به بیمار — مهم‌ترین مسیر بازاریابی.
//
// همین یک ستون (`leads.converted_patient_id`) کل انتساب درآمد به کمپین را ممکن
// می‌کند، پس نوشتنش باید اتمی باشد: `status = 'won'` و `converted_patient_id` و
// `converted_at` **با هم**، وگرنه دو قید `CHECK` جلویش را می‌گیرند.
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { validateCustomValues } from "@/lib/custom-fields"
import { storablePhone } from "@/lib/digits"
import { isUniqueViolation, nextPatientCode } from "@/lib/patient-code"
import { canWriteLine } from "@/lib/scope"
import { LEAD_CONSUME_ROLES, lockPatientCreation, patientByPhone } from "@/lib/marketing"
import { leadConvertSchema } from "@/lib/schemas"

const leads = schema.leads
const patients = schema.patients
const lines = schema.serviceLines
const events = schema.leadEvents
const defs = schema.customFieldDefs

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    // بدنهٔ خالی مجاز است: «بیمار تازه، بدون مالکِ شخصی» (کد `C`)
    const raw = await request.json().catch(() => null)
    const parsed = leadConvertSchema.safeParse(raw ?? {})
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    // کد بیمار از بیشینهٔ کدهای موجود ساخته می‌شود و دو درخواست هم‌زمان می‌توانند
    // یک کد بگیرند؛ در نقض یکتایی کل تراکنش دوباره اجرا می‌شود (الگوی `POST /patients`)
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await withTenant(session.tid, async (tx) => {
          // ترتیب قفل با POST /patients یکی است؛ ساخت هم‌زمان از دو مسیر
          // نمی‌تواند شمارهٔ یکسان را دوبار بسازد یا با قفل سرنخ deadlock کند.
          await lockPatientCreation(tx, session.tid)
          const [lead] = await tx.select().from(leads).where(and(
            eq(leads.id, id),
            session.role === "secretary" ? eq(leads.forReception, true) : undefined,
          )).limit(1).for("update")
          if (!lead) throw new HttpError(404, "سرنخ پیدا نشد")
          if (lead.convertedPatientId) {
            if (body.patientId && body.patientId !== lead.convertedPatientId) {
              throw new HttpError(409, "این درخواست قبلاً به پروندهٔ دیگری وصل شده است")
            }
            return {
              lead: {
                id: lead.id, name: lead.name, phone: lead.phone, status: lead.status,
                convertedPatientId: lead.convertedPatientId, convertedAt: lead.convertedAt,
              },
              patient: null, patientId: lead.convertedPatientId, alreadyConverted: true,
            }
          }

          let patientId = body.patientId ?? null
          let created: typeof patients.$inferSelect | null = null

          if (patientId) {
            const [patient] = await tx
              .select({ id: patients.id })
              .from(patients)
              .where(eq(patients.id, patientId))
              .limit(1)
            if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
            // یکتاییِ `converted_patient_id` این را هم می‌گیرد، ولی پیامِ پایگاه
            // داده به کاربر نمی‌خورد؛ اینجا گرفتنش جمله‌ای می‌دهد که معنی دارد
            const [taken] = await tx
              .select({ id: leads.id })
              .from(leads)
              .where(eq(leads.convertedPatientId, patientId))
              .limit(1)
            if (taken) throw new HttpError(409, "این بیمار قبلاً از سرنخ دیگری تبدیل شده است")
          } else {
            const phone = lead.phone ? storablePhone(lead.phone) : null
            const duplicate = await patientByPhone(tx, session, phone)
            if (duplicate) {
              throw new HttpError(409, `این شماره از قبل پرونده دارد (${duplicate.code})؛ پروندهٔ موجود را انتخاب کنید`)
            }
            // همان قواعد `POST /patients`: مالکیت لاینی است، ارائه‌دهنده فقط
            // حرف دوم کد را می‌سازد و باید عضو همان لاین باشد
            const originLineId = body.originLineId ?? null
            const originProviderId = originLineId ? (body.originProviderId ?? null) : null
            if (originLineId) {
              const [line] = await tx
                .select({ id: lines.id, ownsClients: lines.ownsClients })
                .from(lines)
                .where(eq(lines.id, originLineId))
                .limit(1)
              if (!line) throw new HttpError(400, "لاین مالک پیدا نشد")
              if (!line.ownsClients) {
                throw new HttpError(400, "این لاین مالکیت مستقل مشتری ندارد — مشتری‌اش مال کلینیک است")
              }
              if (!canWriteLine(session, originLineId)) {
                throw new HttpError(403, "فقط می‌توانید در لاین خودتان بیمار ثبت کنید")
              }
              if (originProviderId) {
                const [provider] = await tx
                  .select({ lineId: schema.providers.lineId })
                  .from(schema.providers)
                  .where(eq(schema.providers.id, originProviderId))
                  .limit(1)
                if (!provider) throw new HttpError(400, "ارائه‌دهندهٔ مالک پیدا نشد")
                if (provider.lineId !== originLineId) {
                  throw new HttpError(400, "ارائه‌دهنده عضو این لاین نیست")
                }
              }
            }

            // پروندهٔ زادهٔ سرنخ نباید از قاعده‌ای که `POST /patients` دارد
            // معاف باشد: فیلدِ سفارشیِ اجباری اگر هست، همین‌جا هم اجباری است،
            // وگرنه از این در پرونده‌ای ساخته می‌شود که از در اصلی رد می‌شد
            const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "patient"))
            const custom = validateCustomValues(fieldDefs, {})
            if (!custom.ok) {
              throw new HttpError(
                400,
                "پروندهٔ بیمار فیلد اجباری دارد؛ اول بیمار را از «بیماران» بساز و بعد سرنخ را به همان وصل کن",
              )
            }

            const code = await nextPatientCode(tx, originLineId, originProviderId)
            if (!code) throw new HttpError(400, "لاین یا ارائه‌دهندهٔ مالک پیدا نشد")

            const [inserted] = await tx
              .insert(patients)
              .values({
                tenantId: session.tid,
                code,
                originLineId,
                originProviderId,
                name: lead.name,
                phone,
                birthDate: body.birthDate ?? null,
                custom: custom.data,
              })
              .returning()
            created = inserted
            patientId = inserted.id
            await logAudit(tx, session, {
              action: "create",
              entity: "patient",
              entityId: inserted.id,
            diff: { name: lead.name, phone, code, fromLeadId: id },
            })
          }

          const convertedAt = new Date()
          const [updated] = await tx
            .update(leads)
            .set({
              status: "won",
              convertedPatientId: patientId,
              convertedAt,
              // سرنخِ بسته دیگر سررسید تماس ندارد، وگرنه تا ابد در فهرست
              // «امروز باید زنگ بزنی» می‌ماند
              nextFollowUpAt: null,
              lostReason: null,
              updatedAt: convertedAt,
            })
            .where(eq(leads.id, id))
            // ستون‌چینی عمدی: منشی این پاسخ را می‌گیرد و `GET /leads/:id` از او
            // دریغ شده. `returning()`ِ خام `note` و `lostReason` و `ownerUserId`
            // را هم می‌داد — همان چیزی که `v1.22` از فهرست برداشت
            .returning({
              id: leads.id,
              name: leads.name,
              phone: leads.phone,
              status: leads.status,
              convertedPatientId: leads.convertedPatientId,
              convertedAt: leads.convertedAt,
            })

          await tx.insert(events).values({
            tenantId: session.tid,
            leadId: id,
            kind: "status",
            note: created ? `تبدیل به بیمار ${created.code}` : "به پروندهٔ بیمار موجود وصل شد",
            createdBy: session.uid ?? null,
          })

          await logAudit(tx, session, {
            action: "convert",
            entity: "lead",
            entityId: id,
            diff: { convertedPatientId: patientId, convertedAt: convertedAt.toISOString() },
          })

          return { lead: updated, patient: created, patientId, alreadyConverted: false }
        })
        return NextResponse.json(result, { status: result.alreadyConverted ? 200 : 201 })
      } catch (error) {
        if (error instanceof HttpError) return jsonError(error.status, error.message)
        if (isUniqueViolation(error)) {
          // دو یکتاییِ متفاوت به این‌جا می‌رسند و فقط یکی‌شان با تلاش دوباره حل
          // می‌شود. برخوردِ `converted_patient_id` یعنی سرنخِ دیگری همین بیمار
          // را برداشته — سه بار تکرارش بی‌فایده است و پیامش هم بی‌ربط
          if (String(error).includes("leads_converted_patient_unique")) {
            return jsonError(409, "این بیمار قبلاً از سرنخ دیگری تبدیل شده است")
          }
          if (attempt < 3) continue
          return jsonError(409, "ثبت هم‌زمان بیمار؛ لطفاً دوباره تلاش کنید")
        }
        throw error
      }
    }
  },
  // منشی هم اینجاست: دکمهٔ «پرونده بساز و نوبت بده» در «پیگیری‌ها» همین را
  // صدا می‌زند. بدون آن، منشی از فرمِ عادی می‌رود و انتسابِ کمپین می‌شکند
  [...LEAD_CONSUME_ROLES],
)
