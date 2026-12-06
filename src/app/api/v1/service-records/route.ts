import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { canGrantDiscount } from "@/lib/discount-auth"
import { logAudit } from "@/lib/audit"
import {
  CLINIC_LASER_LINE_CODE,
  pickClinicLaserProvider,
} from "@/lib/clinic-laser"
import { validateCustomValues } from "@/lib/custom-fields"
import { consumeSession, type PackageItem } from "@/lib/package"
import { OPEN_RECALL_STATES, recallSuppressed } from "@/lib/recall"
import { serviceRecordCreateSchema } from "@/lib/schemas"
import { canWriteLine, lineScope, ownerWriteScope } from "@/lib/scope"
import { assertPeriodsOpen } from "@/lib/settlement-db"
import { assertPatientFileAllowsClinical } from "@/lib/patient-file-guard"
import { itemHasOpenLots, resolveLotForUsage } from "@/lib/stock-lots"
import { amountForOwnLineClientAppointment } from "@/lib/line-visit"
import {
  checkOverPrice,
  OVER_PRICE_CODE,
  overPriceBlockMessage,
  overPricePersistFields,
  resolveCatalogPrice,
} from "@/lib/over-price"

const records = schema.serviceRecords
const services = schema.serviceCatalog
const providers = schema.providers
const patients = schema.patients
const lines = schema.serviceLines
const defs = schema.customFieldDefs

const listColumns = {
  id: records.id,
  patientId: records.patientId,
  patientName: patients.name,
  patientCode: patients.code,
  serviceId: records.serviceId,
  serviceName: services.name,
  providerId: records.providerId,
  providerName: providers.name,
  lineId: records.lineId,
  performedAt: records.performedAt,
  amount: records.amount,
  discount: records.discount,
  paidAmount: records.paidAmount,
  paymentMethod: records.paymentMethod,
  // بدون این، جلسهٔ دوره از خدمت عادیِ پرداخت‌نشده تشخیص‌پذیر نبود — هر دو
  // `amount > 0` و `paidAmount = 0` دارند و بدهی دوره دوبار شمرده می‌شد
  patientPackageId: records.patientPackageId,
  confirmedAt: records.confirmedAt,
  note: records.note,
  overPriceExplanation: records.overPriceExplanation,
  overPriceCatalogAmount: records.overPriceCatalogAmount,
  custom: records.custom,
}

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { pageSize, offset } = parsePaging(params)

  const patient = params.get("patient")
  if (patient && !z.uuid().safeParse(patient).success) return jsonError(400, "بیمار نامعتبر است")

  const where = and(
    lineScope(session, records.lineId),
    patient ? eq(records.patientId, patient) : undefined,
  )

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select(listColumns)
      .from(records)
      .innerJoin(patients, eq(patients.id, records.patientId))
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .where(where)
      .orderBy(desc(records.performedAt), records.id)
      .limit(pageSize)
      .offset(offset)
    // شمارش باید همان joinهای فهرست را داشته باشد وگرنه total با ردیف‌ها نمی‌خواند
    const [totals] = await tx
      .select({ n: count() })
      .from(records)
      .innerJoin(patients, eq(patients.id, records.patientId))
      .innerJoin(services, eq(services.id, records.serviceId))
      .innerJoin(providers, eq(providers.id, records.providerId))
      .where(where)
    // شرح ویزیت متنِ بالینی است و `sales` هیچ دامنهٔ ردیفی ندارد (`lineScope`
    // برایش `undefined` است) — یعنی بی این‌ها کلِ دفترِ کلینیک را می‌خواند.
    // فروش برای فروختنِ دوره نام و مبلغ لازم دارد، نه شرح درمان.
    return {
      rows: session.role === "sales" ? rows.map((r) => ({ ...r, note: null })) : rows,
      total: totals?.n ?? 0,
    }
  })
  return NextResponse.json(result)
  // فهرست نقش صریح است، نه ضمنی: `lineScope` دامنهٔ ردیف‌ها را محدود می‌کند ولی
  // خودش تعیین نمی‌کند کدام نقش‌ها اصلاً حق خواندن نام و مبلغ بیمار را دارند
}, ["management", "secretary", "line", "sales"])

export const POST = withAuth(
  async (request, { session }) => {
    const parsed = serviceRecordCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data
    const discountShared = body.discountShared ?? 0
    const discountClinic =
      body.discountClinic ??
      (body.discountShared === undefined && body.discountClinic === undefined
        ? (body.discount ?? 0)
        : 0)
    const discountTotal = discountShared + discountClinic
    // LAZ-67: secretary + manager may grant both types; providers cannot
    if (discountTotal > 0 && !canGrantDiscount(session))
      return jsonError(403, "تخفیف فقط از دسترسی منشی یا مدیریت ثبت می‌شود")

    if (!canWriteLine(session, body.lineId)) {
      return jsonError(403, "فقط می‌توانید در لاین خودتان خدمت ثبت کنید")
    }

    try {
      const row = await withTenant(session.tid, async (tx) => {
        // FK از RLS عبور می‌کند، پس وجود ردیف‌ها صریح و داخل تنانت بررسی می‌شود.
        // بین-لاینی مجاز است: بیمار لاین A می‌تواند خدمت لاین B بگیرد (کمیسیون فاز ۳).

        // دوره تسویه بسته یعنی حقوق قطعی شده — رکورد جدید با تاریخ داخل آن
        // پذیرفته نمی‌شود (از `v1.39` همان کمکیِ مشترکِ مسیرهای قرارداد)
        const performedAt = new Date(body.performedAt)
        await assertPeriodsOpen(tx, performedAt, performedAt)

        /**
         * بیمار جدا از بقیهٔ `exists` چک می‌شود چون `origin_line_id`ش لازم است.
         *
         * ⚠️ این‌جا `ownerWriteScope` **عمداً** به کار نرفت: آن تابع بین‌لاینی
         * را هم می‌بندد و بین‌لاینی طبق کامنت بالا مجاز است (کمیسیون فاز ۳).
         * تصمیم مالک (`v1.34`) فقط دربارهٔ **استخر مشترک** بود، پس گارد هم
         * فقط همان را می‌بندد و یک ذره بیشتر نه — وگرنه رکوردِ خدمتِ بیمارِ
         * لاینِ دیگر هم می‌مرد. (یافتهٔ بازبینی: قبلاً این مسیر اصلاً دامنه
         * نداشت و لاین روی استخر مشترک هم رکورد می‌زد، هم پیگیری می‌بست.)
         */
        const [patient] = await tx
          .select({ originLineId: patients.originLineId, fileStatus: patients.fileStatus })
          .from(patients)
          .where(eq(patients.id, body.patientId))
          .limit(1)
        if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
        // قفل سخت پروندهٔ نیمه‌باز (LAZ-36) — هشدار UI کافی نیست
        assertPatientFileAllowsClinical(patient)
        if (session.role === "line" && patient.originLineId === null) {
          throw new HttpError(403, "پروندهٔ بی‌مالک را منشی ثبت می‌کند")
        }
        const [service] = await tx
          .select({
            id: services.id,
            lineId: services.lineId,
            touchUpDays: services.touchUpDays,
            repeatDays: services.repeatDays,
            defaultPrice: services.defaultPrice,
          })
          .from(services)
          .where(eq(services.id, body.serviceId))
          .limit(1)
        if (!service) throw new HttpError(400, "خدمت پیدا نشد")
        // تصمیم مالک (2026-08-09): لاین رکورد باید همان لاین خودِ خدمت باشد.
        // وگرنه با انتخاب لاین دلخواه در فرم می‌شد کمیسیون ارجاع بین-لاینی جعل کرد.
        // کمیسیون واقعی همچنان از تفاوت لاین رکورد با `patients.origin_line_id` می‌آید.
        if (service.lineId !== body.lineId) {
          throw new HttpError(400, "لاین انتخاب‌شده با لاین این خدمت یکی نیست")
        }
        // بدون این چک، lineId مستأجر دیگر از FK رد می‌شد و رکورد برای همیشه از تاریخچه غیب می‌شد
        const [line] = await tx
          .select({
            recallsEnabled: lines.recallsEnabled,
            ownsClients: lines.ownsClients,
            code: lines.code,
          })
          .from(lines)
          .where(eq(lines.id, body.lineId))
          .limit(1)
        if (!line) throw new HttpError(400, "لاین پیدا نشد")

        // لیزر کلینیک (LAZ-68): هر خدمت لاین L → ارائه‌دهنده اجباری «واحد لیزر»
        // (auto-select؛ خالی/اشتباه پذیرفته نمی‌شود)
        let providerId = body.providerId
        if (line.code === CLINIC_LASER_LINE_CODE) {
          const onLine = await tx
            .select({ id: providers.id, name: providers.name, lineId: providers.lineId })
            .from(providers)
            .where(eq(providers.lineId, body.lineId))
          const unit = pickClinicLaserProvider(onLine, body.lineId)
          if (!unit) {
            throw new HttpError(409, "واحد لیزر کلینیک روی لاین لیزر تعریف نشده است")
          }
          providerId = unit.id
        }

        // وجودِ صرف کافی نیست: موتور تسویه `providerId` را بی‌قیدوشرط اعتبار می‌دهد و
        // زیر قاعدهٔ صددرصد (v1.7) کل `net` پای همان شخص می‌نشیند. بدون این قید،
        // کاربر نقش «لاین» می‌توانست هر ارائه‌دهندهٔ دیگری در مستأجر را روی رکورد
        // خودش بگذارد و پول را جای دیگری ببرد. آینهٔ همان چکی که `POST /patients`
        // روی `origin_provider_id` دارد.
        const [provider] = await tx
          .select({ id: providers.id, lineId: providers.lineId })
          .from(providers)
          .where(eq(providers.id, providerId))
          .limit(1)
        if (!provider) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
        if (provider.lineId !== body.lineId)
          throw new HttpError(400, "ارائه‌دهنده عضو لاین این خدمت نیست")

        // خدمتِ حین ویزیت (طرح `4a`) باید به نوبتِ **همان بیمار** بچسبد، وگرنه
        // مبلغش روی صندوقِ کسِ دیگری می‌نشست
        let ownLineClient = false
        if (body.appointmentId) {
          const [appointment] = await tx
            .select({
              patientId: schema.appointments.patientId,
              ownLineClient: schema.appointments.ownLineClient,
            })
            .from(schema.appointments)
            .where(eq(schema.appointments.id, body.appointmentId))
            .limit(1)
          if (!appointment) throw new HttpError(400, "نوبت پیدا نشد")
          if (appointment.patientId !== body.patientId)
            throw new HttpError(400, "این نوبت برای بیمار دیگری است")
          ownLineClient = appointment.ownLineClient
        }

        const fieldDefs = await tx.select().from(defs).where(eq(defs.entity, "service_record"))
        const custom = validateCustomValues(fieldDefs, body.custom ?? {})
        if (!custom.ok) {
          throw new HttpError(400, Object.values(custom.errors)[0] ?? "فیلدهای سفارشی نامعتبرند")
        }

        // جلسهٔ دوره: مبلغ را سرور از قیمت دوره حساب می‌کند، نه کلاینت.
        // قفل ردیف قبل از خواندن شمارنده — وگرنه دو ثبت هم‌زمان یک جلسه را دوبار خرج می‌کنند.
        let amount: number
        let sessionNumber: number | null = null
        if (body.patientPackageId) {
          const [pkg] = await tx
            .select({
              id: schema.patientPackages.id,
              patientId: schema.patientPackages.patientId,
              // snapshot فروش — ویرایش کاتالوگ دورهٔ نیمه‌مصرف را عقب‌گرد نمی‌کند
              itemsAtSale: schema.patientPackages.itemsAtSale,
              price: schema.patientPackages.priceAtSale,
              canceledAt: schema.patientPackages.canceledAt,
            })
            .from(schema.patientPackages)
            // دفاع در عمق: نقش «لاین» نباید جلسهٔ دورهٔ بیمار لاین دیگر را خرج کند
            .innerJoin(patients, eq(patients.id, schema.patientPackages.patientId))
            .where(
              and(
                eq(schema.patientPackages.id, body.patientPackageId),
                ownerWriteScope(session, patients.originLineId),
              ),
            )
            .limit(1)
            // قفل ردیف دوره: بدون آن دو ثبت هم‌زمان هر دو مانده را کافی می‌دیدند
            .for("update", { of: schema.patientPackages })
          if (!pkg) throw new HttpError(400, "دوره پیدا نشد")
          if (pkg.canceledAt) throw new HttpError(400, "این دوره لغو شده و جلسهٔ تازه نمی‌گیرد")

          // مصرف از شمردن خودِ رکوردها می‌آید (v1.16) — شمارنده و واقعیت یکی می‌مانند
          const usedRows = await tx
            .select({ serviceId: records.serviceId, n: count() })
            .from(records)
            .where(eq(records.patientPackageId, body.patientPackageId))
            .groupBy(records.serviceId)
          const usedByService = Object.fromEntries(usedRows.map((u) => [u.serviceId, u.n]))

          const use = consumeSession(
            {
              patientId: pkg.patientId,
              price: pkg.price,
              items: (pkg.itemsAtSale as PackageItem[]) ?? [],
              usedByService,
            },
            { patientId: body.patientId, serviceId: body.serviceId },
          )
          if (!use.ok) throw new HttpError(409, use.error)
          // جلسهٔ دوره مبلغ ندارد (تصمیم مالک ۲۰۲۶-۱۰-۱۱): درآمد و سهمِ ارائه‌دهنده از
          // **پولِ دریافتیِ دوره** در ماهِ دریافت می‌آید (`computePeriod`)، نه از تقسیم قیمت بر جلسه‌ها
          amount = 0
          sessionNumber = usedRows.reduce((s, u) => s + u.n, 0) + 1

          // `sessions_used` از v1.16 مشتق است؛ ستون فقط برای سازگاری به‌روز می‌ماند
          await tx
            .update(schema.patientPackages)
            .set({ sessionsUsed: sessionNumber, updatedAt: new Date() })
            .where(eq(schema.patientPackages.id, body.patientPackageId))
        } else if (body.amount === undefined) {
          // اسکیما همین حالا جلویش را می‌گیرد؛ این کمربندِ fail-closed است تا اگر
          // آن قید روزی شل شد، خدمت رایگان بی‌صدا ثبت نشود
          throw new HttpError(400, "مبلغ الزامی است")
        } else {
          amount = body.amount
        }

        // T-19 / v2.06: نوبت «مراجع خود لاین» همیشه صفرریالی می‌ماند حتی اگر
        // پنل ویزیت قیمت کاتالوگ بفرستد (پرچم قبلاً به کلاینت نمی‌رسید).
        amount = amountForOwnLineClientAppointment(ownLineClient, amount)
        const effectiveDiscountShared = ownLineClient ? 0 : discountShared
        const effectiveDiscountClinic = ownLineClient ? 0 : discountClinic
        const effectiveDiscountTotal = effectiveDiscountShared + effectiveDiscountClinic
        const paidAmount = ownLineClient ? 0 : body.paidAmount

        // LAZ-86: amount above catalog needs a non-empty explanation (all roles).
        // Package sessions are server-priced at 0 and never trip this.
        const catalogAmount = resolveCatalogPrice({ defaultPrice: service.defaultPrice })
        const overCheck = checkOverPrice(amount, catalogAmount, body.overPriceExplanation)
        if (overCheck.over && !overCheck.explanationOk) {
          throw new HttpError(
            400,
            overPriceBlockMessage(overCheck.catalogAmount, overCheck.enteredAmount),
            OVER_PRICE_CODE,
          )
        }
        const overFields = overPricePersistFields(overCheck, body.overPriceExplanation)

        const [inserted] = await tx
          .insert(records)
          .values({
            tenantId: session.tid,
            patientId: body.patientId,
            serviceId: body.serviceId,
            providerId,
            lineId: body.lineId,
            patientPackageId: body.patientPackageId ?? null,
            appointmentId: body.appointmentId ?? null,
            performedAt: new Date(body.performedAt),
            locationContext: body.locationContext ?? null,
            amount,
            discount: effectiveDiscountTotal,
            discountShared: effectiveDiscountShared,
            discountClinic: effectiveDiscountClinic,
            // پول دوره هنگام خرید گرفته شده — جلسه دریافتی تازه ندارد
            paidAmount,
            paymentMethod: body.paymentMethod ?? null,
            // تأیید پذیرش (v1.15): پزشک ادعا می‌کند، پذیرش تأیید می‌کند. ثبتِ
            // خودِ پذیرش/مدیریت همان لحظه تأییدشده است — کسی نباید کار خودش را
            // دوباره تأیید کند.
            confirmedAt: session.role === "line" ? null : new Date(),
            confirmedBy: session.role === "line" ? null : session.uid,
            overPriceExplanation: overFields.overPriceExplanation,
            overPriceCatalogAmount: overFields.overPriceCatalogAmount,
            custom: custom.data,
          })
          .returning()

        if (!body.patientPackageId && paidAmount > 0) {
          const { bridgeServiceRecordPaidLedger } = await import("@/lib/cash-ledger-write")
          let startsAt: Date | null = null
          if (body.appointmentId) {
            const [appt] = await tx
              .select({ startsAt: schema.appointments.startsAt })
              .from(schema.appointments)
              .where(eq(schema.appointments.id, body.appointmentId))
              .limit(1)
            startsAt = appt?.startsAt ?? null
          }
          await bridgeServiceRecordPaidLedger(tx, {
            tenantId: session.tid,
            serviceRecordId: inserted.id,
            paidAmount,
            paymentMethod: body.paymentMethod ?? null,
            appointmentId: body.appointmentId ?? null,
            appointmentStartsAt: startsAt,
            performedAt: new Date(body.performedAt),
            createdBy: session.uid,
          })
        }

        // مصرفی‌ها — بدنه اگر چیزی نگفت، **نسخهٔ خودِ خدمت** مصرف می‌شود
        // (طرح `5b`؛ فرم ثبت خدمت لازم نیست هر بار قلم‌ها را تکرار کند).
        // آرایهٔ خالیِ صریح یعنی «این بار هیچ مصرفی‌ای نداشت» و نسخه را دور می‌زند.
        const usage =
          body.consumables ??
          (await tx
            .select({ itemId: schema.serviceRecipes.itemId, qty: schema.serviceRecipes.qty })
            .from(schema.serviceRecipes)
            .where(eq(schema.serviceRecipes.serviceId, body.serviceId)))
        if (usage.length) {
          const itemIds = usage.map((c) => c.itemId)
          const found = await tx
            .select({ id: schema.consumableItems.id, unitCost: schema.consumableItems.unitCost })
            .from(schema.consumableItems)
            .where(and(inArray(schema.consumableItems.id, itemIds), isNull(schema.consumableItems.archivedAt)))
          const costById = new Map(found.map((f) => [f.id, f.unitCost]))
          const usageRows: Array<{
            tenantId: string
            serviceRecordId: string
            itemId: string
            qty: number
            costAtUse: number
            stockLotId: string | null
          }> = []
          for (const c of usage) {
            const unitCost = costById.get(c.itemId)
            if (unitCost === undefined) throw new HttpError(400, "قلم مصرفی پیدا نشد")
            let stockLotId: string | null = null
            const preferredLot =
              "stockLotId" in c && typeof c.stockLotId === "string" ? c.stockLotId : undefined
            if (await itemHasOpenLots(tx, session.tid, c.itemId)) {
              stockLotId = await resolveLotForUsage(
                tx,
                session.tid,
                c.itemId,
                c.qty,
                preferredLot,
              )
            }
            usageRows.push({
              tenantId: session.tid,
              serviceRecordId: inserted.id,
              itemId: c.itemId,
              qty: c.qty,
              costAtUse: unitCost,
              stockLotId,
            })
          }
          await tx.insert(schema.consumableUsages).values(usageRows)
          // موجودی **به واحد مصرف** کم می‌شود؛ بسته دست‌نخورده می‌ماند (`README §6`).
          // عمداً به صفر گیر نمی‌کند: موجودی منفی یعنی خریدی ثبت نشده و باید دیده
          // شود، نه اینکه بی‌صدا صفر بماند.
          // ترتیب ثابت روی `itemId`: دو ثبتِ هم‌زمان با دو قلم مشترک، اگر هر کدام
          // به ترتیب دیگری قفل بگیرند، به بن‌بست پستگرس می‌خورند
          const ordered = [...usageRows].sort((a, b) => a.itemId.localeCompare(b.itemId))
          for (const line of ordered) {
            await tx
              .update(schema.consumableItems)
              .set({
                stock: sql`${schema.consumableItems.stock} - ${line.qty}`,
                updatedAt: new Date(),
              })
              .where(eq(schema.consumableItems.id, line.itemId))
          }
        }

        // موتور Recall: هر خدمت تا **دو** سررسید می‌سازد — ترمیم و تزریق دوم
        // (تصمیم مالک ۲۰۲۶-۰۸-۱۴). خدمتی که هیچ‌کدام را ندارد، پیگیری نمی‌سازد.
        const dueList = (
          [
            ["touch_up", service.touchUpDays],
            ["repeat", service.repeatDays],
          ] as const
        ).filter((entry): entry is readonly ["touch_up" | "repeat", number] => Boolean(entry[1]))

        let dismissedRecalls: string[] = []
        // لاینِ بی‌پیگیری، یا مشتری ownsClients روی خدمتِ همان لاین: پیگیری کلینیک ساخته نمی‌شود
        const suppressed = recallSuppressed(line, patient.originLineId, body.lineId)
        if (!suppressed && dueList.length > 0) {
          // یادآوری باز قبلی همین بیمار در همین لاین بسته می‌شود — نه بین-لاینی
          // (نقش line نباید یادآوری لاین دیگر را که اصلاً نمی‌بیند ببندد)
          const dismissed = await tx
            .update(schema.recalls)
            .set({
              state: "dismissed",
              resolution: "با ثبت خدمت جدید بسته شد",
              resolvedBy: session.uid,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(schema.recalls.patientId, body.patientId),
                inArray(schema.recalls.state, [...OPEN_RECALL_STATES]),
                inArray(
                  schema.recalls.serviceRecordId,
                  tx
                    .select({ id: records.id })
                    .from(records)
                    .where(eq(records.lineId, body.lineId)),
                ),
              ),
            )
            .returning({ id: schema.recalls.id, assigneeId: schema.recalls.assigneeId })
          dismissedRecalls = dismissed.map((d) => d.id)
          if (dismissed.length) {
            const eventRows = await tx
              .insert(schema.recallEvents)
              .values(
                dismissed.map((recall) => ({
                  tenantId: session.tid,
                  recallId: recall.id,
                  kind: "result" as const,
                  outcome: "dismissed" as const,
                  note: "با ثبت خدمت جدید بسته شد",
                  assigneeId: recall.assigneeId,
                  createdBy: session.uid,
                })),
              )
              .returning({ id: schema.recallEvents.id, recallId: schema.recallEvents.recallId })
            for (const event of eventRows) {
              await logAudit(tx, session, {
                action: "create",
                entity: "recall_event",
                entityId: event.id,
                diff: { recallId: event.recallId, kind: "result", outcome: "dismissed" },
              })
            }
          }
          const performed = new Date(body.performedAt).getTime()
          await tx.insert(schema.recalls).values(
            dueList.map(([kind, days]) => ({
              tenantId: session.tid,
              patientId: body.patientId,
              serviceRecordId: inserted.id,
              kind,
              dueDate: new Date(performed + days * 86_400_000),
            })),
          )
        }

        await logAudit(tx, session, {
          action: "create",
          entity: "service_record",
          entityId: inserted.id,
          // `amount` جدا نوشته می‌شود چون برای جلسهٔ دوره سرور تعیینش کرده، نه بدنه
          // Discount audit always carries user id (session) + timestamp (audit row)
          diff: {
            ...body,
            amount,
            paidAmount,
            discount: effectiveDiscountTotal,
            discountShared: effectiveDiscountShared,
            discountClinic: effectiveDiscountClinic,
            ownLineClient,
            sessionNumber,
            custom: custom.data,
            dismissedRecalls,
            overPriceExplanation: overFields.overPriceExplanation,
            overPriceCatalogAmount: overFields.overPriceCatalogAmount,
          },
        })
        if (overCheck.over) {
          await logAudit(tx, session, {
            action: "over_price",
            entity: "service_record",
            entityId: inserted.id,
            diff: {
              catalogAmount: overCheck.catalogAmount,
              enteredAmount: overCheck.enteredAmount,
              difference: overCheck.difference,
              reason: overFields.overPriceExplanation,
            },
          })
        }
        return inserted
      })
      return NextResponse.json(row, { status: 201 })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message, error.code)
      throw error
    }
  },
  ["management", "secretary", "line"],
)
