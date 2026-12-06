// حذف رکورد خدمت (v1.30) — تنها راهِ «برگرداندنِ» ثبتِ اشتباه.
//
// تا این نسخه هیچ PATCH/DELETE‌ای نبود: خدمتِ اشتباه‌زده تا تسویهٔ ماه می‌رفت،
// مصرفِ انبارش برای همیشه می‌سوخت و جلسهٔ دوره‌اش خرج‌شده می‌ماند. حذف همهٔ
// اثرهای جانبیِ POST را برمی‌گرداند: مصرفی‌ها به انبار برمی‌گردند، یادآوری‌های
// همین رکورد پاک می‌شوند، و شمارندهٔ جلسهٔ دوره از شمردنِ دوبارهٔ رکوردها
// بازسازی می‌شود (همان قاعدهٔ v1.16: شمارنده هرگز جدا از واقعیت نمی‌رود).
//
// چه کسی حذف می‌کند:
// - مدیریت: هر رکوردی (به‌جز رکوردِ داخل دورهٔ تسویهٔ بسته — اول دوره را باز کن)
// - منشی: فقط رکوردِ هنوز تأییدنشده — بعد از تأیید، عدد قطعیِ مالی است
// - لاین: فقط رکوردِ تأییدنشدهٔ لاینِ خودش (همان دامنهٔ نوشتنش)
import { count, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant, type Tx } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalali, formatTehranTime } from "@/lib/date"
import { canWriteLine } from "@/lib/scope"
import { assertPeriodsOpen } from "@/lib/settlement-db"
import { canGrantDiscount } from "@/lib/discount-auth"
import { amountForOwnLineClientAppointment } from "@/lib/line-visit"
import {
  checkOverPrice,
  OVER_PRICE_CODE,
  overPriceBlockMessage,
  overPricePersistFields,
  resolveCatalogPrice,
} from "@/lib/over-price"
import { type SessionPayload } from "@/lib/session"

const records = schema.serviceRecords

/** سقف یک ثبت و سقف کلِ دفتر — بی این‌ها هم ستون و هم کپی‌اش در `audit_logs.diff` بی‌کران رشد می‌کرد */
const MAX_ENTRY = 1000
const MAX_NOTE = 20_000

const noteSchema = z.object({ note: z.string().trim().min(1).max(MAX_ENTRY) })

/** سقف یک ثبتِ مالی — همان سقفِ `rial()` بقیهٔ فرم‌ها */
const MAX_RIAL = 100_000_000_000

/**
 * ویرایش مبلغ (v1.51) — تا امروز هیچ مسیری مبلغِ رکوردِ ثبت‌شده را عوض نمی‌کرد.
 *
 * نتیجه‌اش در عمل: پزشک که پرونده را پر نمی‌کرد، منشی خدمت را از صفحهٔ جلسه
 * اضافه می‌کرد و مبلغ **قیمتِ پیش‌فرضِ خدمت** می‌نشست — که برای «خدمت متفرقه»
 * صفر است. ویزیت با صفر ریال بسته و به صندوق می‌رفت و راهی برای اصلاحش نبود
 * جز حذف و ثبت دوباره.
 *
 * `paidAmount` عمداً این‌جا نیست: پول در `payments` (دفتر صندوق) ثبت می‌شود،
 * نه روی رکورد خدمت. این مسیر فقط **قیمت** را تعیین می‌کند.
 */
const moneySchema = z
  .object({
    amount: z
      .int({ error: "مبلغ باید عدد صحیح ریال باشد" })
      .min(0, { error: "مبلغ نمی‌تواند منفی باشد" })
      .max(MAX_RIAL, { error: "مبلغ غیرواقعی است" }),
    discount: z
      .int({ error: "تخفیف باید عدد صحیح ریال باشد" })
      .min(0, { error: "تخفیف نمی‌تواند منفی باشد" })
      .max(MAX_RIAL, { error: "تخفیف غیرواقعی است" })
      .optional(),
    discountShared: z
      .int({ error: "تخفیف مشترک باید عدد صحیح ریال باشد" })
      .min(0, { error: "تخفیف مشترک نمی‌تواند منفی باشد" })
      .max(MAX_RIAL, { error: "تخفیف مشترک غیرواقعی است" })
      .optional(),
    discountClinic: z
      .int({ error: "تخفیف کلینیک باید عدد صحیح ریال باشد" })
      .min(0, { error: "تخفیف کلینیک نمی‌تواند منفی باشد" })
      .max(MAX_RIAL, { error: "تخفیف کلینیک غیرواقعی است" })
      .optional(),
    /** LAZ-86 — required by server when amount > catalog */
    overPriceExplanation: z
      .string({ error: "توضیحات نامعتبر است" })
      .trim()
      .max(2000, { error: "توضیحات بیش از حد بلند است" })
      .optional(),
  })
  .superRefine((b, ctx) => {
    const shared = b.discountShared ?? 0
    const clinic = b.discountClinic ?? 0
    const total =
      b.discountShared !== undefined || b.discountClinic !== undefined
        ? shared + clinic
        : (b.discount ?? 0)
    if (total > b.amount) {
      ctx.addIssue({
        code: "custom",
        path: ["discount"],
        message: "تخفیف نمی‌تواند از مبلغ بیشتر باشد",
      })
    }
  })

const patchSchema = z.union([noteSchema, moneySchema])

/**
 * دامنهٔ نوشتنِ نقش `line` روی یک رکورد — همان دو شرطِ `DELETE`:
 * لاینِ خودش، و پروندهٔ بی‌مالکِ استخر مشترک (`v1.34`) که خواندنی است نه نوشتنی.
 *
 * عمداً از `DELETE` بیرون کشیده نشد: آن‌جا میانِ این دو یک شرطِ `confirmedAt` هم
 * هست و جابه‌جا کردنش پیامِ خطای مسیرِ حذف را عوض می‌کرد.
 */
async function assertLineMayWrite(tx: Tx, session: SessionPayload, record: typeof records.$inferSelect) {
  if (session.role !== "line") return
  if (!canWriteLine(session, record.lineId))
    throw new HttpError(403, "فقط روی رکورد لاین خودتان می‌توانید بنویسید")
  const [patient] = await tx
    .select({ originLineId: schema.patients.originLineId })
    .from(schema.patients)
    .where(eq(schema.patients.id, record.patientId))
    .limit(1)
  if (patient?.originLineId === null)
    throw new HttpError(403, "پروندهٔ بی‌مالک را منشی مدیریت می‌کند")
}

/**
 * شرح ویزیت (v1.40) — **الحاقی**، نه جایگزینی.
 *
 * پزشک و منشی هر دو روی یک رکورد می‌نویسند؛ اگر این مسیر متن را جایگزین می‌کرد،
 * دومی متنِ اولی را بی‌صدا می‌بُرد و در یادداشتِ بالینی این یعنی از دست رفتنِ
 * واقعیت. پس سرور سربرگِ «نام · تاریخ ساعت» می‌زند و ته دفتر اضافه می‌کند.
 *
 * گاردِ دورهٔ بسته لازم **نیست**: `note` هیچ ورودیِ `computePeriod` نیست (مبلغ،
 * تاریخ، ارائه‌دهنده و لاین دست‌نخورده‌اند) و همین مسیرِ باریک اجازهٔ تغییرشان را
 * هم نمی‌دهد. رکوردِ **تأییدشده** هم باز است — یادداشتِ پیگیری معمولاً بعد از
 * تأیید نوشته می‌شود.
 */
export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const raw = await request.json().catch(() => null)
    const body = patchSchema.safeParse(raw)
    if (!body.success)
      return jsonError(400, body.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const isMoney = "amount" in body.data

    try {
      const result = await withTenant(session.tid, async (tx) => {
        // قفل ردیف: دو نفر هم‌زمان که بنویسند، بی قفل یکی از دو یادداشت گم می‌شد
        const [record] = await tx
          .select()
          .from(records)
          .where(eq(records.id, id))
          .limit(1)
          .for("update")
        if (!record) throw new HttpError(404, "رکورد پیدا نشد")
        await assertLineMayWrite(tx, session, record)

        if (isMoney) {
          const money = body.data as {
            amount: number
            discount?: number
            discountShared?: number
            discountClinic?: number
            overPriceExplanation?: string
          }

          // مبلغِ جلسهٔ دوره را **سرور** تعیین می‌کند (`CONTRACTS` §۴، فاز ۷):
          // قیمت دوره تقسیم بر جلسات، با باقی‌ماندهٔ تقسیم روی جلسهٔ آخر.
          // دست‌کاری دستی‌اش جمعِ دوره را از قیمتِ فروخته‌شده جدا می‌کرد.
          if (record.patientPackageId !== null)
            throw new HttpError(400, "مبلغ جلسهٔ دوره را سیستم تعیین می‌کند و ویرایش نمی‌شود")

          let ownLineClient = false
          if (record.appointmentId) {
            const [appt] = await tx
              .select({ ownLineClient: schema.appointments.ownLineClient })
              .from(schema.appointments)
              .where(eq(schema.appointments.id, record.appointmentId))
              .limit(1)
            ownLineClient = Boolean(appt?.ownLineClient)
          }
          const nextAmount = amountForOwnLineClientAppointment(ownLineClient, money.amount)

          const nextShared = ownLineClient
            ? 0
            : money.discountShared !== undefined
              ? money.discountShared
              : money.discountClinic !== undefined || money.discount !== undefined
                ? (money.discountShared ?? 0)
                : record.discountShared
          const nextClinic = ownLineClient
            ? 0
            : money.discountClinic !== undefined
              ? money.discountClinic
              : money.discountShared !== undefined
                ? (money.discountClinic ?? 0)
                : money.discount !== undefined
                  ? money.discount
                  : record.discountClinic
          const discount = nextShared + nextClinic
          const discountChanged =
            discount !== record.discount ||
            nextShared !== record.discountShared ||
            nextClinic !== record.discountClinic
          // LAZ-67: secretary + manager; providers cannot
          if (discountChanged && !canGrantDiscount(session))
            throw new HttpError(403, "تخفیف فقط از دسترسی منشی یا مدیریت ثبت می‌شود")
          // پولِ گرفته‌شده روی رکورد نباید از خالصِ تازه بیشتر شود — همان قیدِ
          // `POST` (`paidAmount ≤ amount − discount`) که ویرایش دور می‌زد
          if (record.paidAmount > nextAmount - discount)
            throw new HttpError(400, "مبلغ خالص از پولِ گرفته‌شده روی این خدمت کمتر می‌شود")

          /**
           * مرزِ `confirmed` این‌جا عمداً **مثل `DELETE` نیست**، فقط برای `line`.
           *
           * دلیلش رفتار واقعیِ ثبت است: `POST /service-records` هر رکوردی را که
           * سازنده‌اش `line` نباشد **همان لحظه تأییدشده** می‌سازد. یعنی خدمتی که
           * منشی از صفحهٔ جلسه اضافه می‌کند، لحظهٔ تولد `confirmed` است — و با
           * گاردِ `DELETE` منشی هرگز نمی‌توانست مبلغِ خودش را تصحیح کند. دقیقاً
           * همان بن‌بستی که این قابلیت برای رفعش ساخته شد (پزشک پرونده را پر
           * نمی‌کند، منشی خدمت را با قیمت پیش‌فرضِ صفر می‌زند).
           *
           * مرزِ واقعیِ مالی `assertPeriodsOpen` پایین است: ماهِ بسته‌شده
           * دست‌نخوردنی می‌ماند. بقیه‌اش با دفتر ممیزی پاسخ‌گوست — هر ویرایش
           * مقدارِ پیش و پس را ثبت می‌کند.
           *
           * برای `line` مرز سرِ جایش می‌ماند: پزشک بعد از تأییدِ پذیرش، عددِ
           * امضاشده را عوض نمی‌کند.
           */
          if (session.role === "line" && record.confirmedAt !== null)
            throw new HttpError(403, "رکورد تأییدشده فقط از دسترسی پذیرش یا مدیریت ویرایش می‌شود")

          // ⚠️ گاردِ دوره **قبل از** هر نوشتنی — همان ترتیبِ `DELETE`
          // (یافتهٔ بازبینی v1.39). عوض‌کردن مبلغِ ماهِ بسته‌شده، تسویهٔ
          // امضاشده را بی‌صدا دروغ می‌کرد.
          await assertPeriodsOpen(tx, record.performedAt, record.performedAt)

          if (discount > money.amount)
            throw new HttpError(400, "تخفیف نمی‌تواند از مبلغ بیشتر باشد")

          // LAZ-86: raising (or keeping) amount above current catalog needs explanation.
          // Prefer a freshly typed explanation; fall back to one already on the row
          // so a discount-only edit of an existing over-price record still works.
          const [svc] = await tx
            .select({ defaultPrice: schema.serviceCatalog.defaultPrice })
            .from(schema.serviceCatalog)
            .where(eq(schema.serviceCatalog.id, record.serviceId))
            .limit(1)
          if (!svc) throw new HttpError(400, "خدمت پیدا نشد")
          const catalogAmount = resolveCatalogPrice({ defaultPrice: svc.defaultPrice })
          const explanation =
            money.overPriceExplanation ?? record.overPriceExplanation ?? undefined
          const overCheck = checkOverPrice(nextAmount, catalogAmount, explanation)
          if (overCheck.over && !overCheck.explanationOk) {
            throw new HttpError(
              400,
              overPriceBlockMessage(overCheck.catalogAmount, overCheck.enteredAmount),
              OVER_PRICE_CODE,
            )
          }
          const overFields = overPricePersistFields(overCheck, explanation)

          await tx
            .update(records)
            .set({
              amount: nextAmount,
              discount,
              discountShared: nextShared,
              discountClinic: nextClinic,
              overPriceExplanation: overFields.overPriceExplanation,
              overPriceCatalogAmount: overFields.overPriceCatalogAmount,
              updatedAt: new Date(),
            })
            .where(eq(records.id, id))
          await logAudit(tx, session, {
            action: "update",
            entity: "service_record",
            entityId: id,
            // مقدارِ پیش و پس + نوع تخفیف — user id و timestamp در ردیف audit
            diff: {
              amount: { from: record.amount, to: nextAmount },
              discount: { from: record.discount, to: discount },
              discountShared: { from: record.discountShared, to: nextShared },
              discountClinic: { from: record.discountClinic, to: nextClinic },
              ownLineClient,
              overPriceExplanation: {
                from: record.overPriceExplanation,
                to: overFields.overPriceExplanation,
              },
              overPriceCatalogAmount: {
                from: record.overPriceCatalogAmount,
                to: overFields.overPriceCatalogAmount,
              },
            },
          })
          if (
            overCheck.over &&
            (nextAmount !== record.amount ||
              overFields.overPriceExplanation !== record.overPriceExplanation)
          ) {
            await logAudit(tx, session, {
              action: "over_price",
              entity: "service_record",
              entityId: id,
              diff: {
                catalogAmount: overCheck.catalogAmount,
                enteredAmount: overCheck.enteredAmount,
                difference: overCheck.difference,
                reason: overFields.overPriceExplanation,
              },
            })
          }
          return {
            id,
            amount: nextAmount,
            discount,
            discountShared: nextShared,
            discountClinic: nextClinic,
            overPriceExplanation: overFields.overPriceExplanation,
            overPriceCatalogAmount: overFields.overPriceCatalogAmount,
          }
        }

        // نامِ نویسنده در نشست نیست (فقط `uid`) و باید خوانده شود؛ نشستِ
        // ساختگیِ توکن `baryon` اصلاً `uid` ندارد، پس نامِ عمومی می‌گیرد
        const [author] = session.uid
          ? await tx
              .select({ name: schema.users.name })
              .from(schema.users)
              .where(eq(schema.users.id, session.uid))
              .limit(1)
          : []

        const now = new Date()
        const head = `— ${author?.name ?? "کاربر سیستم"} · ${formatJalali(now)} ${formatTehranTime(now)}`
        const entry = `${head}\n${(body.data as { note: string }).note}`
        const note = record.note ? `${record.note}\n\n${entry}` : entry
        if (note.length > MAX_NOTE)
          throw new HttpError(400, "دفتر یادداشت این رکورد پر شده است")

        await tx.update(records).set({ note, updatedAt: now }).where(eq(records.id, id))
        await logAudit(tx, session, {
          action: "update",
          entity: "service_record",
          entityId: id,
          // فقط همین ثبت در ممیزی می‌نشیند، نه کلِ دفتر — وگرنه هر یادداشتِ تازه
          // یک کپیِ کاملِ متنِ قبلی هم می‌ساخت.
          // ⚠️ کلید **باید** `note` بماند: `redactPii` مجموعهٔ `FREE_TEXT` را
          // پاک می‌کند و نامِ دیگری (مثلاً `noteAppended`) متنِ بالینی را
          // بی‌پرده در دفتر ممیزی می‌نشاند (یافتهٔ بازبینی v1.40)
          diff: { note: entry },
        })
        return { id, note }
      })
      return NextResponse.json(result)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary", "line"],
)

export const DELETE = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const result = await withTenant(session.tid, async (tx) => {
        // قفل ردیف: حذفِ هم‌زمان با تأییدِ پذیرش یا ثبتِ جلسهٔ بعدیِ همان دوره
        const [record] = await tx
          .select()
          .from(records)
          .where(eq(records.id, id))
          .limit(1)
          .for("update")
        if (!record) throw new HttpError(404, "رکورد پیدا نشد")

        if (session.role === "line") {
          if (!canWriteLine(session, record.lineId))
            throw new HttpError(403, "فقط رکورد لاین خودتان را می‌توانید حذف کنید")
          if (record.confirmedAt !== null)
            throw new HttpError(403, "رکورد تأییدشده فقط از دسترسی مدیریت حذف می‌شود")
          /**
           * حذف بی‌ضرر نیست: پرداختِ برگشتی می‌نشاند، پیگیری‌ها را پاک می‌کند،
           * عکس‌ها را جدا می‌کند و شمارندهٔ دورهٔ بیمار را عوض می‌کند — یعنی
           * نوشتن روی پروندهٔ بیمار. پس همان قفلِ استخر مشترکِ `v1.34` این‌جا
           * هم لازم است، وگرنه رکوردهای پیش از `v1.34` راهِ باز می‌ماندند
           * (یافتهٔ بازبینی). بین‌لاینی مثل مسیرِ ساخت باز می‌ماند.
           */
          const [patient] = await tx
            .select({ originLineId: schema.patients.originLineId })
            .from(schema.patients)
            .where(eq(schema.patients.id, record.patientId))
            .limit(1)
          if (patient?.originLineId === null)
            throw new HttpError(403, "پروندهٔ بی‌مالک را منشی مدیریت می‌کند")
        }
        if (session.role === "secretary" && record.confirmedAt !== null)
          throw new HttpError(403, "رکورد تأییدشده فقط از دسترسی مدیریت حذف می‌شود")

        // ⚠️ گاردِ دوره **قبل از** هر نوشتنی. همان تراکنش `rollback` می‌شد، ولی
        // یک بازآراییِ کوچک آن ایمنی را می‌بُرد (یافتهٔ بازبینی v1.39)
        await assertPeriodsOpen(tx, record.performedAt, record.performedAt)

        // پولِ گرفته‌شده روی رکوردِ چسبیده به نوبت با حذف **گم می‌شد**
        // (visitTotals آن را «پول» می‌شمارد و صندوق روزش را جمع می‌زند —
        // یافتهٔ بازبینی v1.30). خدمت پس گرفته می‌شود ولی پولِ گرفته‌شده واقعاً
        // در کشو است، پس دریافتی به یک ردیفِ دفترِ پرداخت روی همان نوبت منتقل
        // می‌شود: `paid` ثابت می‌ماند، `total` به‌اندازهٔ خدمتِ حذف‌شده پایین
        // می‌آید، و اگر باید به بیمار برگردد راهش استردادِ عادیِ ریل است.
        // روش `cash` است چون `payment_method`ِ رکورد متنِ آزاد است و enum نیست؛
        // یادداشتِ ردیف مبدأ را می‌گوید. رکوردِ بی‌نوبت در صندوق نیست و مبلغ و
        // دریافتی‌اش با هم از گزارش می‌روند — حذفش چیزی لازم ندارد.
        let movedPaid = 0
        if (record.paidAmount > 0 && record.appointmentId !== null) {
          const {
            voidLedgerBySource,
            dualWritePaymentLedger,
            tillMethodFromRecord,
          } = await import("@/lib/cash-ledger-write")
          await voidLedgerBySource(tx, {
            tenantId: session.tid,
            source: "service_record",
            sourceId: record.id,
            voidedBy: session.uid,
            voidReason: "service record deleted; paid moved to payments",
          })
          // ص6: prefer stored till enum when present; else cash + note (historical free-text)
          const movedMethod = tillMethodFromRecord(record.paymentMethod)
          const movedNote =
            movedMethod === "cash" && record.paymentMethod && record.paymentMethod !== "cash"
              ? `انتقال خودکار دریافتیِ رکوردِ حذف‌شده (روش متنی: ${record.paymentMethod})`
              : "انتقال خودکار دریافتیِ رکوردِ حذف‌شده"
          const [movedPay] = await tx.insert(schema.payments).values({
            tenantId: session.tid,
            appointmentId: record.appointmentId,
            kind: "payment",
            method: movedMethod,
            amount: record.paidAmount,
            note: movedNote,
            createdBy: session.uid,
            // ⚠️ همان روزِ دریافتِ واقعی، نه امروز (فاز ۲). دفترِ صندوق
            // (`dayLedger`) ردیف را با `created_at` در روزش جمع می‌زند؛ با
            // «الان»، پولی که آن روز گرفته شده بود دوباره در کشوی امروز می‌نشست
            createdAt: record.performedAt,
          }).returning({ id: schema.payments.id })
          const [appt] = await tx
            .select({ startsAt: schema.appointments.startsAt })
            .from(schema.appointments)
            .where(eq(schema.appointments.id, record.appointmentId))
            .limit(1)
          if (movedPay && appt) {
            await dualWritePaymentLedger(tx, {
              tenantId: session.tid,
              paymentId: movedPay.id,
              appointmentId: record.appointmentId,
              appointmentStartsAt: appt.startsAt,
              kind: "payment",
              method: movedMethod,
              amount: record.paidAmount,
              note: movedNote,
              createdBy: session.uid,
            })
          }
          movedPaid = record.paidAmount
        }

        // ۱) مصرفی‌ها به انبار برمی‌گردند — همان ترتیبِ ثابتِ itemId که POST برای
        // پرهیز از بن‌بست استفاده می‌کند
        const usages = await tx
          .select({
            id: schema.consumableUsages.id,
            itemId: schema.consumableUsages.itemId,
            qty: schema.consumableUsages.qty,
            costAtUse: schema.consumableUsages.costAtUse,
          })
          .from(schema.consumableUsages)
          .where(eq(schema.consumableUsages.serviceRecordId, id))
        const ordered = [...usages].sort((a, b) => a.itemId.localeCompare(b.itemId))
        for (const line of ordered) {
          await tx
            .update(schema.consumableItems)
            .set({
              stock: sql`${schema.consumableItems.stock} + ${line.qty}`,
              updatedAt: new Date(),
            })
            .where(eq(schema.consumableItems.id, line.itemId))
        }
        if (usages.length) {
          await tx
            .delete(schema.consumableUsages)
            .where(eq(schema.consumableUsages.serviceRecordId, id))
        }

        // ۲) یادآوری‌های ساخته‌شده از همین رکورد — FK اجازهٔ ماندنشان نمی‌دهد؛
        // یادآوریِ قبلی‌ای که این ثبت بسته بود عمداً برنمی‌گردد (در ممیزی هست)
        const deletedRecalls = await tx
          .delete(schema.recalls)
          .where(eq(schema.recalls.serviceRecordId, id))
          .returning({ id: schema.recalls.id, state: schema.recalls.state })

        // ۳) عکسِ چسبیده به این رکورد مالِ **بیمار** است و می‌ماند — فقط پیوندش
        // باز می‌شود، وگرنه FK حذف را با 500 خام می‌شکست (یافتهٔ بازبینی)
        await tx
          .update(schema.patientPhotos)
          .set({ serviceRecordId: null, updatedAt: new Date() })
          .where(eq(schema.patientPhotos.serviceRecordId, id))

        // ۴) خود رکورد
        await tx.delete(records).where(eq(records.id, id))

        // ۵) شمارندهٔ جلسهٔ دوره از شمردنِ دوبارهٔ رکوردها بازسازی می‌شود.
        // قفلِ ردیفِ دوره قبل از شمردن — وگرنه ثبتِ هم‌زمانِ جلسهٔ بعدی بین
        // count و update می‌نشست و شمارنده یکی کم می‌ماند (یافتهٔ بازبینی)
        if (record.patientPackageId) {
          await tx
            .select({ id: schema.patientPackages.id })
            .from(schema.patientPackages)
            .where(eq(schema.patientPackages.id, record.patientPackageId))
            .limit(1)
            .for("update")
          const [used] = await tx
            .select({ n: count() })
            .from(records)
            .where(eq(records.patientPackageId, record.patientPackageId))
          await tx
            .update(schema.patientPackages)
            .set({ sessionsUsed: used?.n ?? 0, updatedAt: new Date() })
            .where(eq(schema.patientPackages.id, record.patientPackageId))
        }

        await logAudit(tx, session, {
          action: "delete",
          entity: "service_record",
          entityId: id,
          // کل ردیف **پهن‌شده** در diff می‌نشیند — حذف باید از روی ممیزی
          // بازسازی‌شدنی باشد، و پهن‌کردن لازم است چون `redactPii` فقط
          // کلیدهای سطح بالا را می‌بیند؛ تو در تو، `custom` (کد ملی و …)
          // بی‌پرده در ممیزی می‌نشست (یافتهٔ راستی‌آزمایی v1.30)
          diff: {
            ...record,
            restoredUsages: usages,
            deletedRecalls,
            movedPaid,
          },
        })
        return {
          id,
          restoredItems: usages.length,
          deletedRecalls: deletedRecalls.length,
          movedPaid,
        }
      })
      return NextResponse.json(result)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management", "secretary", "line"],
)
