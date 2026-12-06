import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { logAudit, logBulkRead } from "@/lib/audit"
import { validateCustomValues } from "@/lib/custom-fields"
import { storablePhone, toLatinDigits } from "@/lib/digits"
import { OPEN_LEAD_STATUS, lockPatientCreation, openLeadByPhone, patientByPhone } from "@/lib/marketing"
import { isUniqueViolation, nextPatientCode } from "@/lib/patient-code"
import { patientCreateSchema } from "@/lib/schemas"
import { canWriteLine, ownerScope } from "@/lib/scope"

const patients = schema.patients
const lines = schema.serviceLines
const defs = schema.customFieldDefs

/** جستجو در نام، شماره تماس و کد بیمار — همه نقش‌ها می‌خوانند، «لاین» فقط لاین خودش */
export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { page, pageSize, offset } = parsePaging(params)

  const line = params.get("line")
  // `none` = پرونده‌های خودِ کلینیک، بدون لاین (فاز ۳)
  if (line && line !== "none" && !z.uuid().safeParse(line).success) return jsonError(400, "لاین نامعتبر است")

  const fileStatus = params.get("fileStatus")
  if (fileStatus && fileStatus !== "partial" && fileStatus !== "complete") {
    return jsonError(400, "وضعیت پرونده نامعتبر است")
  }

  const q = params.get("q")?.trim()
  const filters = [
    // استخر مشترک (`origin_line_id` خالی) برای نقش «لاین» بسته است
    ownerScope(session, patients.originLineId),
    line === "none" ? isNull(patients.originLineId) : line ? eq(patients.originLineId, line) : undefined,
    fileStatus === "partial" || fileStatus === "complete" ? eq(patients.fileStatus, fileStatus) : undefined,
  ]
  if (q) {
    // کد و شماره تماس ممکن است با ارقام فارسی یا لاتین تایپ شوند — هر دو به لاتین
    // نرمال می‌شوند. % و _ در ilike معنای wildcard دارند و باید escape شوند.
    const esc = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
    const latin = esc(toLatinDigits(q))
    // ذخیرهٔ موبایل `09…` است؛ جست‌وجوی `+98…` باید همان را ببیند (`storablePhone`)
    const phoneNeedle = esc(storablePhone(q))
    filters.push(
      or(
        ilike(patients.name, `%${esc(q)}%`),
        ilike(patients.phone, `%${phoneNeedle}%`),
        // تکه‌ای از کد هم کافی است: تایپ «3046» باید «C3046» را بیاورد
        ilike(patients.code, `%${latin}%`),
        sql`${patients.custom}->>'file_no' like ${`%${latin}%`}`,
      ),
    )
  }
  const where = and(...filters)

  // آخرین مراجعه — صفحهٔ پذیرش بدون آن نمی‌تواند «فعال/قدیمی» را از هم جدا کند.
  // زیرکوئری همبسته است ولی فقط روی ردیف‌های همین صفحه (حداکثر `pageSize`) اجرا می‌شود.
  const lastVisitAt = sql<string | null>`(
    select max(sr.performed_at) from service_records sr where sr.patient_id = ${patients.id}
  )`.as("lastVisitAt")

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select({
        id: patients.id,
        code: patients.code,
        name: patients.name,
        phone: patients.phone,
        originProviderId: patients.originProviderId,
        originLineId: patients.originLineId,
        fileStatus: patients.fileStatus,
        custom: patients.custom,
        createdAt: patients.createdAt,
        lastVisitAt,
      })
      .from(patients)
      .where(where)
      // جدیدترین پرونده اول — ساخت از UI دیگر تهٔ فهرستِ شمارهٔ اکسل گم نمی‌شود
      .orderBy(desc(patients.createdAt), patients.code, patients.id)
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx.select({ n: count() }).from(patients).where(where)
    const total = totals?.n ?? 0
    await logBulkRead(tx, session, "patient", { page, pageSize, total, filtered: !!q })
    return { rows, total }
  })
  return NextResponse.json(result)
})

export const POST = withAuth(
  async (request, { session }) => {
    const parsed = patientCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    // کد از بیشینه کدهای موجود ساخته می‌شود؛ دو درخواست هم‌زمان می‌توانند یک کد
    // بگیرند، پس در نقض یکتایی کل تراکنش (نه فقط کد) دوباره اجرا می‌شود.
    for (let attempt = 1; ; attempt++) {
      try {
        const row = await withTenant(session.tid, async (tx) => {
          const phone = body.phone ? storablePhone(body.phone) : null
          await lockPatientCreation(tx, session.tid)
          /**
           * گاردِ مشترکِ تکراری (`patientByPhone`) — همان صافیِ «از قبل بیمار
           * است» که `bulk` و `POST /leads` و `convert` دارند، این‌بار جلوی
           * خودِ پروندهٔ دوم: روی `patients.phone` یکتایی نیست و منشی با فرمِ
           * عادی همان شخص را دوباره می‌ساخت (یافتهٔ بازبینی).
           *
           * جست‌وجو با دیدِ خودِ نقش تنگ شده، پس این `409` چیزی نمی‌گوید که
           * `GET /patients` به همین نقش نمی‌گفت. کد در پیام است تا منشی همان
           * پرونده را از جست‌وجوی پذیرش باز کند.
           */
          const dup = await patientByPhone(tx, session, phone)
          if (dup) {
            throw new HttpError(409, `این شماره از قبل پرونده دارد (${dup.code}) — از جست‌وجوی پذیرش همان را باز کنید`)
          }
          const fileStatus = body.fileStatus === "partial" ? "partial" : "complete"
          // پروندهٔ نیمه‌باز فقط نام+تلفن است — فیلد سفارشیِ اجباری آن را متوقف نکند
          const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "patient"))
          const custom =
            fileStatus === "partial"
              ? { ok: true as const, data: {} as Record<string, unknown> }
              : validateCustomValues(fieldDefs, body.custom ?? {})
          if (!custom.ok) {
            throw new HttpError(400, Object.values(custom.errors)[0] ?? "فیلدهای سفارشی نامعتبرند")
          }

          // مالکیت = لاین، و فقط لاینی که `owns_clients` دارد. بقیهٔ لاین‌ها
          // مالک نیستند، پس مشتری‌شان مشتری کلینیک است — نه اینکه بی‌صدا به آن
          // لاین بچسبد و بعد قاعدهٔ صددرصد را جای اشتباهی فعال کند.
          const originLineId = body.originLineId ?? null
          // ارائه‌دهنده بدون لاین بی‌معناست: حرف دوم کد از حرف اول جدا نمی‌شود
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
              // ارائه‌دهندهٔ لاین دیگر یعنی کدی که با مالکیتش نمی‌خواند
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

          const code = await nextPatientCode(tx, originLineId, originProviderId)
          if (!code) throw new HttpError(400, "لاین یا ارائه‌دهندهٔ مالک پیدا نشد")

          const [inserted] = await tx
            .insert(patients)
            .values({
              tenantId: session.tid,
              code,
              originLineId,
              originProviderId,
              name: body.name,
              phone,
              birthDate: body.birthDate ?? null,
              fileStatus,
              custom: custom.data,
            })
            .returning()

          /**
           * پروندهٔ تازهٔ **کلینیک** یک سرنخِ تبدیل‌شده هم می‌سازد.
           *
           * چرا: تا امروز تنها راهِ ورودِ سرنخ، تایپِ دستیِ تک‌تک بود، پس
           * «مراجعهٔ حضوری» و «معرفی دوست» — که بیشترین سهم را دارند — هیچ‌جا
           * شمرده نمی‌شدند و ترکیبِ منبع فقط تصویری از کارِ دستیِ فروش بود.
           * حالا خودِ پذیرش آمار را می‌سازد.
           *
           * `status: 'won'` بعلاوهٔ `convertedPatientId` **با هم** درج می‌شوند —
           * قیدِ `leads_won_has_patient` دقیقاً همین هم‌ارزی را می‌خواهد. این
           * تنها راهِ دیگرِ رسیدن به `won` است و مثل `convert`، بیمار را
           * **همین‌جا** دارد؛ `PATCH` همچنان `won` را نمی‌پذیرد.
           *
           * صاحبِ سرنخ همان ثبت‌کننده است (همان قرارِ `POST /leads`).
           *
           * **مشتریِ لاینِ مالک از این در نمی‌آید** (تصمیم مالک ۲۰۲۶-۰۸-۱۵):
           * از بازاریابیِ کلینیک نیامده، پس نه `source` می‌خواهد نه در قیفِ
           * کلینیک شمرده می‌شود. شرط روی `originLineId` است نه بر نبودِ
           * `source`، وگرنه یک `source`ِ اضافیِ ارسالی از رابطِ قدیمی، مشتریِ
           * لاین را دوباره داخل قیف می‌کرد.
           *
           * **و اگر همین شماره از قبل سرنخِ باز داشته باشد، ردیفِ تازه ساخته
           * نمی‌شود — همان سرنخ بسته می‌شود** (`openLeadByPhone`). این حالت وقتی
           * پیش می‌آید که منشی به‌جای دکمهٔ «پرونده بساز و نوبت بده» فرمِ عادیِ
           * پرونده را پر کند. منبعِ خودِ سرنخ نگه داشته می‌شود نه `body.source`:
           * سرنخ می‌داند از کدام کمپین آمده، فرمِ پذیرش فقط حدسِ منشی است.
           */
          // پروندهٔ نیمه‌باز هنوز «بیمار جدیدِ قیف» نیست — سرنخ را موقع تکمیل می‌سازیم
          if (!originLineId && fileStatus === "complete") {
            const open = await openLeadByPhone(tx, inserted.phone)
            /**
             * شرطِ وضعیت روی `UPDATE` لازم است، نه تزئینی: بینِ خواندن و
             * نوشتن، یک `convert`ِ هم‌زمان می‌تواند همین سرنخ را به بیمارِ
             * دیگری وصل کرده باشد. بدون این شرط، `UPDATE` بی‌صدا رویش
             * می‌نوشت و بیمارِ اول یتیم می‌شد — نه سرنخی، نه شمرده‌شدن در
             * «بیمار جدید»، نه انتسابِ درآمد، و **هیچ خطایی هم نه**، چون هیچ
             * قیدی نمی‌شکند (یافتهٔ بازبینی، `v1.24`).
             * `rowCount` صفر یعنی یکی زودتر رسید، پس مسیرِ سرنخِ تازه می‌رویم.
             */
            const claimed =
              open &&
              (
                await tx
                  .update(schema.leads)
                  .set({
                    status: "won",
                    convertedPatientId: inserted.id,
                    convertedAt: inserted.createdAt,
                    // وگرنه تا ابد در فهرستِ «تماس‌های بازاریابی» می‌ماند
                    nextFollowUpAt: null,
                    updatedAt: inserted.createdAt,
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
                note: `پرونده از میز پذیرش ساخته شد (${code})`,
                createdBy: session.uid ?? null,
              })
            } else if (body.source) {
              await tx.insert(schema.leads).values({
                tenantId: session.tid,
                name: inserted.name,
                phone: inserted.phone,
                source: body.source,
                status: "won",
                ownerUserId: session.uid ?? null,
                convertedPatientId: inserted.id,
                convertedAt: inserted.createdAt,
              })
            }
          }

          // شماره نرمال‌شده — audit باید با خود رکورد یکی باشد
          await logAudit(tx, session, {
            action: "create",
            entity: "patient",
            entityId: inserted.id,
            diff: { ...body, phone: inserted.phone ?? undefined, code, custom: custom.data },
          })
          return inserted
        })
        return NextResponse.json(row, { status: 201 })
      } catch (error) {
        if (error instanceof HttpError) return jsonError(error.status, error.message)
        if (isUniqueViolation(error)) {
          if (attempt < 3) continue
          return jsonError(409, "ثبت هم‌زمان بیمار؛ لطفاً دوباره تلاش کنید")
        }
        throw error
      }
    }
  },
  /**
   * ⚠️ ساختِ پرونده **بدون نقش `line`** (تصمیم مالک، `v1.36`).
   *
   * لاین قبلاً می‌توانست پروندهٔ تازهٔ بی‌مالک بسازد و بعد — با قفلِ استخر
   * مشترکِ `v1.34` — حقِ ویرایشِ همان را نداشت. تقارنِ عجیبی بود و ضمناً
   * همین مسیر سرنخِ باز را هم `won` می‌کند، یعنی لاین قیفِ بازاریابی را
   * دست می‌زد. راهِ لاین برای مراجعِ تازه همان «معرفی به منشی» است
   * (`ReferralDialog` در `/appointments` و `/my-day`).
   *
   * `sales` اضافه شد: مدیر فروش پرونده باز می‌کند. مسیرِ تبدیلِ سرنخ
   * (`LEAD_CONSUME_ROLES`) از قبل همین سه نقش را داشت، پس دو راهِ ساختِ
   * پرونده حالا یک فهرست نقش دارند.
   */
  ["management", "secretary", "sales"],
)
