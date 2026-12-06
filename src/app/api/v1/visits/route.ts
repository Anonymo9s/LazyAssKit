// نمای یک روز از دید «جریان کار»: صف پذیرش، کیِ داخل ویزیت است، و بدهیِ صندوق.
//
// عمداً **یک** مسیر برای چهار صفحه است (`4a` پنل پزشک، `4b` پذیرش، «جریان
// امروز»، و `8b` صندوق): هر چهارتا دقیقاً همین ردیف را می‌خواهند و فقط
// گروه‌بندی‌شان فرق می‌کند. چهار مسیر جدا یعنی چهار جای نگه‌داری برای یک کوئری.
import { and, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { receivedBetween } from "@/lib/cash-day"
import { schema, withTenant } from "@/db"
import { dayWindow } from "@/lib/appointment"
import { jsonError, withAuth } from "@/lib/api-utils"
import { isCashDailyClose } from "@/lib/cash-daily-close"
import { depositHeldForTill, isCashDailyPanel } from "@/lib/cash-daily-panel"
import { isCashModuleConnect } from "@/lib/cash-module-connect"
import { tehranIsoDate } from "@/lib/date"
import { canReadOwner, ownerScope } from "@/lib/scope"
import { linkedProviderId } from "@/lib/user-db"
import { readDepositCustom } from "@/lib/cash-deposit"
import { visitTotals } from "@/lib/visit"

const appts = schema.appointments
const patients = schema.patients
const services = schema.serviceCatalog
const providers = schema.providers
const records = schema.serviceRecords
const payments = schema.payments
const packagePayments = schema.packagePayments
const patientPackages = schema.patientPackages
const packages = schema.packages

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const dayParam = params.get("day") ?? tehranIsoDate(new Date())
  const window = dayWindow(dayParam)
  if (!window) return jsonError(400, "روز نامعتبر است (YYYY-MM-DD)")
  // «ویزیت‌های باز روزهای قبل» در `/flow`: همان ردیف و همان دامنه، فقط به‌جای
  // پنجرهٔ روز، نوبت‌های `in_visit`ِ پیش از آن روز که کسی «پایان» نزده
  const openEarlier = params.get("open") === "earlier"

  const result = await withTenant(session.tid, async (tx) => {
    /**
     * «روزِ من» یعنی روزِ **من** (v1.43). تا این نسخه هر سه پزشکِ یک لاین یک
     * فهرست یکسان می‌دیدند — نوبت‌های همدیگر — چون این مسیر هیچ دامنه‌ای روی
     * ارائه‌دهنده نداشت و فقط نامِ بیمارِ لاینِ دیگر را پنهان می‌کرد.
     *
     * فقط برای نقش `line` و فقط وقتی حسابش به ارائه‌دهنده وصل است. حسابِ
     * وصل‌نشده رفتار قبلی را نگه می‌دارد، وگرنه پزشکی که هنوز وصل نشده
     * ناگهان صفحهٔ خالی می‌دید و فکر می‌کرد سیستم خراب است.
     */
    const mineOnly =
      session.role === "line" ? await linkedProviderId(tx, session) : null

    const query = tx
      .select({
        id: appts.id,
        startsAt: appts.startsAt,
        endsAt: appts.endsAt,
        status: appts.status,
        visitStartedAt: appts.visitStartedAt,
        visitEndedAt: appts.visitEndedAt,
        prepaidAmount: appts.prepaidAmount,
        ownLineClient: appts.ownLineClient,
        custom: appts.custom,
        patientId: patients.id,
        patientName: patients.name,
        patientCode: patients.code,
        patientPhone: patients.phone,
        patientFileStatus: patients.fileStatus,
        patientOriginLineId: patients.originLineId, // مالکیت + تکمیل پرونده
        serviceId: services.id,
        serviceName: sql<string>`coalesce(${services.name}, case when ${appts.ownLineClient} then 'مراجع خود لاین' end, ${appts.note}, 'نوبت')`,
        extraServiceIds: appts.extraServiceIds,
        note: appts.note,
        providerId: appts.providerId,
        providerName: providers.name,
        // لاینِ پیش‌فرضِ انتخاب‌گرِ خدمت (v2.00)
        providerLineId: providers.lineId,
      })
      .from(appts)
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .leftJoin(services, eq(services.id, appts.serviceId))
      .leftJoin(providers, eq(providers.id, appts.providerId))
      .where(
        and(
          openEarlier ? eq(appts.status, "in_visit") : gte(appts.startsAt, window.from),
          lt(appts.startsAt, openEarlier ? window.from : window.to),
          mineOnly ? eq(appts.providerId, mineOnly) : undefined,
        ),
      )
      .orderBy(appts.startsAt)
    // ponytail: fixed cap on stale open visits; paginate if a clinic ever leaves 200 open
    const rows = await (openEarlier ? query.limit(200) : query)

    const extraIds = [...new Set(rows.flatMap((r) => r.extraServiceIds))]
    const extraNames = new Map(
      extraIds.length
        ? (await tx.select({ id: services.id, name: services.name }).from(services).where(inArray(services.id, extraIds))).map(
            (s) => [s.id, s.name] as const,
          )
        : [],
    )
    const ids = rows.map((r) => r.id)
    // خدمت‌های ثبت‌شدهٔ همین نوبت‌ها و پول گرفته‌شده‌شان — دو کوئری دسته‌ای،
    // نه یکی per-ردیف
    const [recordRows, paymentRows] = ids.length
      ? await Promise.all([
          tx
            .select({
              id: records.id,
              appointmentId: records.appointmentId,
              // شناسهٔ خدمت هم لازم است: پنل ویزیت «انجام شد»ِ خدمتِ نوبت را با
              // نام مقایسه می‌کرد و دو خدمت هم‌نام حالت غلط می‌ساختند (v1.30)
              serviceId: records.serviceId,
              serviceName: services.name,
              providerName: providers.name,
              amount: records.amount,
              discount: records.discount,
              discountShared: records.discountShared,
              discountClinic: records.discountClinic,
              // این دو برای محاسبهٔ درست باقی‌مانده لازم‌اند: پول گرفته‌شده روی
              // خودِ رکورد، و جلسه‌ای که پولش هنگام فروش دوره گرفته شده
              paidAmount: records.paidAmount,
              patientPackageId: records.patientPackageId,
              // تأیید پذیرش (v1.15) — تا خالی است، نوبت تسویه‌شدنی نیست
              confirmedAt: records.confirmedAt,
              // شرح ویزیت (v1.40) — پنل ویزیت هم نشانش می‌دهد هم به آن اضافه می‌کند.
              // `lineId` فقط برای دامنه‌دارکردنِ همین `note` است
              lineId: records.lineId,
              note: records.note,
            })
            .from(records)
            .innerJoin(services, eq(services.id, records.serviceId))
            .innerJoin(providers, eq(providers.id, records.providerId))
            .where(inArray(records.appointmentId, ids)),
          tx
            .select({
              id: payments.id,
              appointmentId: payments.appointmentId,
              kind: payments.kind,
              method: payments.method,
              amount: payments.amount,
              // چک و نسیه (۲۰۲۶-۰۸-۱۷) — بدون سررسید، ردیفِ چک در صندوق از
              // یک نقدی قابل تشخیص نیست
              dueDate: payments.dueDate,
              reference: payments.reference,
              createdAt: payments.createdAt,
            })
            .from(payments)
            .where(inArray(payments.appointmentId, ids))
            .orderBy(payments.createdAt),
        ])
      : [[], []]

    // دریافتی‌های دورهٔ همین روز (v1.30) — پولی که واقعاً وارد صندوق شده ولی به
    // هیچ نوبتی نمی‌چسبد. نقش «لاین» صندوق‌دار نیست و اصلاً نمی‌بیندش (fail-closed).
    // حالت `open=earlier` فقط ردیف‌ها را می‌خواهد؛ دفترِ روز آن‌جا بی‌معناست
    const dayPackagePayments =
      session.role === "line" || openEarlier
        ? []
        : await tx
            .select({
              id: packagePayments.id,
              // ویرایش/حذفِ مدیر از ستونِ صندوق (v2.00) نشانیِ دوره را می‌خواهد
              patientPackageId: packagePayments.patientPackageId,
              amount: packagePayments.amount,
              method: packagePayments.method,
              // استردادِ لغو دوره (فاز ۶) از دریافتیِ روز کم می‌شود
              kind: packagePayments.kind,
              createdAt: packagePayments.createdAt,
              patientName: patients.name,
              packageName: packages.name,
            })
            .from(packagePayments)
            .innerJoin(patientPackages, eq(patientPackages.id, packagePayments.patientPackageId))
            .innerJoin(patients, eq(patients.id, patientPackages.patientId))
            .innerJoin(packages, eq(packages.id, patientPackages.packageId))
            .where(
              and(
                gte(packagePayments.createdAt, window.from),
                lt(packagePayments.createdAt, window.to),
                // برای سه نقشِ مجاز بی‌اثر است؛ محضِ آینده اگر فهرست نقش‌ها یا
                // شاخهٔ fail-closed بالا جابه‌جا شد (یافتهٔ بازبینی)
                ownerScope(session, patients.originLineId),
              ),
            )
            .orderBy(packagePayments.createdAt)

    // جمعِ دفتریِ روز (v1.30): پرداخت/استردادِ ثبت‌شده در **این روز**، روی هر
    // نوبتی — از جمله بدهیِ دیروزی که امروز تسویه شد. جمعِ قبلی از
    // `totals.paid`ِ نوبت‌های همین روز می‌آمد و پولِ امروزِ نوبتِ قدیمی را در
    // روزِ خودش می‌نشاند، نه در کشوی امروزِ صندوق (یافتهٔ بازبینی).
    const [tenantRow] = await tx
      .select({ config: schema.tenants.config })
      .from(schema.tenants)
      .limit(1)
    const panelOn = isCashDailyPanel(tenantRow?.config)
    const closeOn = isCashDailyClose(tenantRow?.config)
    const moduleConnectOn = isCashModuleConnect(tenantRow?.config)
    const zeroLedger = {
      payments: 0,
      deferred: 0,
      refunds: 0,
      recordPaid: 0,
      olderVisits: 0,
      received: 0,
      cutover: false,
      depositHeld: 0,
      dailyPanel: panelOn,
      dailyClose: closeOn,
      moduleConnect: moduleConnectOn,
      byMethod: { pos: 0, cash: 0, transfer: 0, cheque: 0, credit: 0 },
    }
    const { isCashLedgerCutover, ledgerPaidNetForAppointment } = await import("@/lib/cash-ledger")
    const cutover = isCashLedgerCutover(tenantRow?.config)
    const depositHeld = depositHeldForTill(
      rows.map((r) => {
        const d = readDepositCustom(r.custom)
        return {
          depositPhase: d.phase,
          prepaidAmount: r.prepaidAmount,
          depositAmount: d.amount > 0 ? d.amount : undefined,
        }
      }),
    )
    const dayLedger =
      session.role === "line" || openEarlier
        ? zeroLedger
        : await (async () => {
            const rb = await receivedBetween(tx, window.from, window.to, {
              tenantConfig: tenantRow?.config,
            })
            if (cutover) {
              return {
                payments: rb.byMethod.pos + rb.byMethod.cash + rb.byMethod.transfer,
                deferred: rb.byMethod.cheque + rb.byMethod.credit,
                refunds: 0,
                recordPaid: 0,
                olderVisits: 0,
                received: rb.received,
                cutover: true,
                depositHeld,
                dailyPanel: panelOn,
                dailyClose: closeOn,
                moduleConnect: moduleConnectOn,
                byMethod: rb.byMethod,
              }
            }
            const [pay] = await tx
              .select({
                // چک و نسیه پولِ کشو نیستند (فاز ۲): جدا جمع می‌شوند تا «دریافتی
                // این روز» با شمارشِ کشو بخواند
                payments: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'payment' and ${payments.method} not in ('cheque', 'credit')), 0)`,
                deferred: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'payment' and ${payments.method} in ('cheque', 'credit')), 0)`,
                refunds: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'refund'), 0)`,
                // وصولِ بدهیِ روزهای قبل (۲۰۲۶-۰۹-۳۰): پولِ کشو هست ولی فروشِ امروز نیست
                olderVisits: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.kind} = 'payment' and ${payments.method} not in ('cheque', 'credit') and ${appts.startsAt} < ${window.from}), 0)`,
              })
              .from(payments)
              .innerJoin(appts, eq(appts.id, payments.appointmentId))
              .where(and(gte(payments.createdAt, window.from), lt(payments.createdAt, window.to)))
            const [rec] = await tx
              .select({
                recordPaid: sql<string>`coalesce(sum(${records.paidAmount}), 0)`,
              })
              .from(records)
              .where(
                and(
                  gte(records.performedAt, window.from),
                  lt(records.performedAt, window.to),
                  isNull(records.patientPackageId),
                ),
              )
            return {
              payments: Number(pay?.payments ?? 0),
              deferred: Number(pay?.deferred ?? 0),
              refunds: Number(pay?.refunds ?? 0),
              recordPaid: Number(rec?.recordPaid ?? 0),
              olderVisits: Number(pay?.olderVisits ?? 0),
              received:
                Number(pay?.payments ?? 0) -
                Number(pay?.refunds ?? 0) +
                Number(rec?.recordPaid ?? 0),
              cutover: false,
              depositHeld,
              dailyPanel: panelOn,
              dailyClose: closeOn,
              moduleConnect: moduleConnectOn,
              // تفکیکِ روش (۲۰۲۶-۱۰-۱۱): پرداختِ نوبت + قسطِ دوره، استرداد منفی
              byMethod: rb.byMethod,
            }
          })()

    const ledgerPaidByAppt = new Map<string, number>()
    if (cutover && session.role !== "line" && !openEarlier) {
      for (const r of rows) {
        ledgerPaidByAppt.set(
          r.id,
          await ledgerPaidNetForAppointment(tx, session.tid, r.id),
        )
      }
    }
    const { isWalletEnabled, sumWalletAppliedForVisit } = await import("@/lib/patient-wallet")
    const walletOn = isWalletEnabled(tenantRow?.config)
    const walletAppliedByAppt = new Map<string, number>()
    // Flag OFF: skip N+1 apply sums (walletApplied stays 0; flag-off parity).
    if (walletOn) {
      for (const r of rows) {
        walletAppliedByAppt.set(r.id, await sumWalletAppliedForVisit(tx, r.id))
      }
    }
    // نقش «لاین» نام و تلفن و مبلغ را فقط برای بیمارِ لاین خودش می‌بیند.
    // استخر مشترک (`origin_line_id` خالی) و لاین دیگر هر دو «رزرو» می‌مانند.
    const visitRows = rows.map((r) => {
      const mine = canReadOwner(session, r.patientOriginLineId)
      const rowRecords = recordRows.filter((x) => x.appointmentId === r.id)
      const rowPayments = paymentRows.filter((x) => x.appointmentId === r.id)
      const totals = visitTotals({
        prepaidAmount: r.prepaidAmount,
        services: rowRecords.map((x) => ({
          amount: x.amount,
          discount: x.discount,
          paidAmount: x.paidAmount,
          fromPackage: x.patientPackageId !== null,
          confirmed: x.confirmedAt !== null,
        })),
        payments: rowPayments.map((x) => ({
          kind: x.kind,
          amount: x.amount,
          reference: x.reference,
        })),
        ledgerPaidNet: cutover ? (ledgerPaidByAppt.get(r.id) ?? 0) : null,
        walletApplied: walletAppliedByAppt.get(r.id) ?? 0,
      })
      return {
        id: r.id,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        status: r.status,
        visitStartedAt: r.visitStartedAt?.toISOString() ?? null,
        visitEndedAt: r.visitEndedAt?.toISOString() ?? null,
        // دسترسی‌نداشتن یعنی «رزرو» بدون نام و تلفن و مبلغ
        restricted: !mine,
        patient: mine
          ? {
              id: r.patientId,
              name: r.patientName,
              code: r.patientCode,
              phone: r.patientPhone,
              fileStatus: r.patientFileStatus,
              originLineId: r.patientOriginLineId,
            }
          : null,
        // نام خدمت هم افشا نمی‌شود: «چه درمانی» خودش دادهٔ بیمار است و
        // `availability` هم همین کار را می‌کند. شکل شیء عمداً حفظ می‌شود چون
        // شش صفحه بی‌قید `service.name` را می‌خوانند
        service: { id: r.serviceId, name: mine ? r.serviceName : "رزرو" },
        // توضیحِ نوبتِ بی‌خدمت (۲۰۲۶-۱۰-۱۰) — `service.id` خالی یعنی خدمت هنوز معلوم نیست
        note: mine ? r.note : null,
        // خدمت‌های همراهِ همین نوبت — پنل ویزیت برای هرکدام «انجام شد» می‌گذارد
        extraServices: mine ? r.extraServiceIds.map((id) => ({ id, name: extraNames.get(id) ?? "خدمت" })) : [],
        provider: r.providerId ? { id: r.providerId, name: r.providerName, lineId: r.providerLineId } : null,
        prepaidAmount: mine ? r.prepaidAmount : 0,
        ownLineClient: mine ? r.ownLineClient : false,
        depositPhase: mine ? readDepositCustom(r.custom).phase : "none",
        depositAmount: mine
          ? (() => {
              const amt = readDepositCustom(r.custom).amount
              return amt > 0 ? amt : undefined
            })()
          : undefined,
        // خدمت‌های همین ویزیت (پنل پزشک اینها را ویرایش می‌کند)
        records: mine
          ? rowRecords.map((x) => ({
              id: x.id,
              serviceId: x.serviceId,
              serviceName: x.serviceName,
              providerName: x.providerName,
              amount: x.amount,
              discount: x.discount,
              discountShared: x.discountShared,
              discountClinic: x.discountClinic,
              confirmed: x.confirmedAt !== null,
              // شرحِ لاینِ دیگر روی پروندهٔ خودِ این لاین هم بالینی است
              note: session.role === "line" && x.lineId !== session.lineId ? null : x.note,
            }))
          : [],
        payments: mine
          ? rowPayments.map((x) => ({
              id: x.id,
              kind: x.kind,
              method: x.method,
              amount: x.amount,
              dueDate: x.dueDate,
              reference: x.reference,
              createdAt: x.createdAt.toISOString(),
            }))
          : [],
        totals: mine
          ? totals
          : { total: 0, paid: 0, discount: 0, remaining: 0, unconfirmed: 0, settled: true },
      }
    })

    return {
      rows: visitRows,
      packagePayments: dayPackagePayments.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
      })),
      dayLedger,
    }
  })

  // نام و تلفن بیمار دارد و خروجی به نقشِ نشست وابسته است
  return NextResponse.json(
    {
      day: dayParam,
      rows: result.rows,
      packagePayments: result.packagePayments,
      dayLedger: result.dayLedger,
    },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
}, ["management", "secretary", "line", "sales"])
