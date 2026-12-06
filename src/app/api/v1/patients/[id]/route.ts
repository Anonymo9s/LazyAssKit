import { and, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { mergeCustomValues } from "@/lib/custom-fields"
import { storablePhone } from "@/lib/digits"
import { OPEN_LEAD_STATUS, openLeadByPhone } from "@/lib/marketing"
import { isUniqueViolation } from "@/lib/patient-code"
import { validateCompletePatient } from "@/lib/patient-file-complete"
import { patientPatchSchema } from "@/lib/schemas"
import { ownerScope, ownerWriteScope } from "@/lib/scope"
import { assertRecordPeriodsOpen } from "@/lib/settlement-db"

const patients = schema.patients
const defs = schema.customFieldDefs

/**
 * کد پرونده در برگه‌های چاپی و پیامک‌های قدیمی نشسته، پس **خودکار** عوض
 * نمی‌شود؛ ولی از ۲۰۲۶-۰۸-۱۷ مدیریت می‌تواند دستی درستش کند. لازم شد چون
 * انتقال مالکیت پرونده (همان روز) پیشوند کد را جا می‌گذارد: پروندهٔ `FT2996`
 * بعد از رفتن به استخر مشترک باید `C…` بشود.
 */
const MANAGEMENT_ONLY = ["code", "originLineId"] as const

export const GET = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  const [row] = await withTenant(session.tid, (tx) =>
    tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, id), ownerScope(session, patients.originLineId)))
      .limit(1),
  )
  if (!row) return jsonError(404, "بیمار پیدا نشد")
  return NextResponse.json(row)
})

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const body = await request.json().catch(() => null)
    /**
     * کد و لاین مالک هر دو فقط کارِ مدیریت‌اند (تصمیم مالک ۲۰۲۶-۰۸-۱۷).
     * بدون گاردِ لاین، نقشِ `line` می‌توانست پروندهٔ استخر مشترک را به نام
     * لاینِ خودش بزند یا پروندهٔ خودش را از دسترسِ بقیه بیرون ببرد — یعنی
     * `ownerScope` را از داخل دور بزند. کد هم چون روی برگه‌های چاپی رفته،
     * دستِ همه نباشد بهتر است.
     */
    if (body && typeof body === "object" && session.role !== "management") {
      const blocked = MANAGEMENT_ONLY.filter((k) => k in body)
      if (blocked.length) {
        return jsonError(
          403,
          blocked.includes("code")
            ? "تغییر کد پرونده فقط از دسترسی مدیریت انجام می‌شود"
            : "تغییر لاین مالک فقط از دسترسی مدیریت انجام می‌شود",
        )
      }
    }

    const parsed = patientPatchSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    // `source` روی patients نیست — فقط برای تکمیل و ساخت سرنخ
    const { custom, phone, source, ...rest } = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        // فیلتر لاین همین‌جا اعمال می‌شود، پس نقش «لاین» بیمار لاین دیگر را نمی‌بیند
        // قفل ردیف — دو PATCH هم‌زمان بدون آن، merge فیلد سفارشی همدیگر را می‌بلعیدند
        const [current] = await tx
          .select()
          .from(patients)
          .where(and(eq(patients.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
          .for("update")
        if (!current) throw new HttpError(404, "بیمار پیدا نشد")

        const changes: Partial<typeof patients.$inferInsert> = { ...rest }
        if (phone !== undefined) changes.phone = phone === null ? null : storablePhone(phone)

        // لاین مقصد باید واقعاً وجود داشته باشد. کلید خارجی هم می‌گرفتش، ولی با
        // `500`ِ بی‌معنی؛ اینجا پیام فارسی می‌دهد. `null` = استخر مشترک.
        if (rest.originLineId) {
          const [line] = await tx
            .select({ id: schema.serviceLines.id })
            .from(schema.serviceLines)
            .where(eq(schema.serviceLines.id, rest.originLineId))
            .limit(1)
          if (!line) throw new HttpError(400, "لاین مالک پیدا نشد")
        }
        // «مشتریِ خودِ لاین» در تسویه از همین ستون خوانده می‌شود
        if (rest.originLineId !== undefined && rest.originLineId !== current.originLineId) {
          await assertRecordPeriodsOpen(tx, eq(schema.serviceRecords.patientId, id))
        }

        if (custom) {
          const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "patient"))
          const merged = mergeCustomValues(
            (current.custom ?? {}) as Record<string, unknown>,
            fieldDefs,
            custom,
          )
          if (!merged.ok) {
            throw new HttpError(400, Object.values(merged.errors)[0] ?? "فیلدهای سفارشی نامعتبرند")
          }
          changes.custom = merged.data
        }

        /**
         * تکمیل پروندهٔ نیمه‌باز (LAZ-36): همان `patients.id`؛ اعتبارسنجی =
         * همان ساخت کامل (`validateCompletePatient`). سرنخ `won` مثل POST create.
         */
        if (rest.fileStatus === "complete" && current.fileStatus === "partial") {
          const nextName = (changes.name as string | undefined) ?? current.name
          const nextPhone =
            changes.phone !== undefined ? (changes.phone as string | null) : current.phone
          const nextOriginLineId =
            changes.originLineId !== undefined ? (changes.originLineId as string | null) : current.originLineId
          const nextCustom =
            (changes.custom as Record<string, unknown> | undefined) ??
            ((current.custom ?? {}) as Record<string, unknown>)
          const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "patient"))
          const validated = validateCompletePatient(
            {
              name: nextName,
              phone: nextPhone,
              originLineId: nextOriginLineId,
              source: source ?? null,
              custom: nextCustom,
            },
            fieldDefs,
          )
          if (!validated.ok) throw new HttpError(400, validated.error)
          changes.custom = validated.custom
          changes.fileStatus = "complete"

          // مثل POST /patients: فقط مشتری کلینیک وارد قیف می‌شود
          if (!nextOriginLineId) {
            const open = await openLeadByPhone(tx, nextPhone)
            const now = new Date()
            const claimed =
              open &&
              (
                await tx
                  .update(schema.leads)
                  .set({
                    status: "won",
                    convertedPatientId: id,
                    convertedAt: now,
                    nextFollowUpAt: null,
                    updatedAt: now,
                  })
                  .where(
                    and(
                      eq(schema.leads.id, open.id),
                      inArray(schema.leads.status, [...OPEN_LEAD_STATUS]),
                    ),
                  )
              ).rowCount === 1

            if (claimed && open) {
              await tx.insert(schema.leadEvents).values({
                tenantId: session.tid,
                leadId: open.id,
                kind: "status",
                note: `پرونده نیمه‌باز کامل شد (${current.code})`,
                createdBy: session.uid ?? null,
              })
            } else if (source) {
              await tx.insert(schema.leads).values({
                tenantId: session.tid,
                name: nextName,
                phone: nextPhone,
                source,
                status: "won",
                ownerUserId: session.uid ?? null,
                convertedPatientId: id,
                convertedAt: now,
              })
            }
          }
        } else if (rest.fileStatus === "complete") {
          // idempotent روی پروندهٔ از قبل کامل
          changes.fileStatus = "complete"
        }

        const [updated] = await tx
          .update(patients)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(patients.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "patient",
          entityId: id,
          diff: {
            ...diffOf(current, changes),
            ...(source && rest.fileStatus === "complete" ? { source } : {}),
          },
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      // کدِ دستی می‌تواند با پروندهٔ دیگری برخورد کند؛ بدون این، `500` می‌داد
      if (isUniqueViolation(error)) return jsonError(409, "این کد قبلاً برای پروندهٔ دیگری ثبت شده است")
      throw error
    }
  },
  ["management", "secretary", "line"],
)
