import { and, asc, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, parseLimit, parsePaging, withAuth } from "@/lib/api-utils"
import { toIsoDateOnly } from "@/lib/date"
import { OPEN_LEAD_STATUS } from "@/lib/marketing"
import {
  MARKETING_MAX,
  MARKETING_PAGE,
  OPEN_RECALL_STATES,
  RECALL_LEAD_DAYS,
  weekWindow,
  weeklyOpenStateDefault,
} from "@/lib/recall"
import {
  parseRecallListFilters,
  recallLatestSmsFields,
  recallListFilterWhere,
} from "@/lib/recall-query"
import { canWriteOwner } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"

const recalls = schema.recalls
const patients = schema.patients
const records = schema.serviceRecords
const services = schema.serviceCatalog
const leads = schema.leads
const campaigns = schema.campaigns
const lines = schema.serviceLines

const events = schema.recallEvents
const assignedUsers = alias(schema.users, "recall_assignee")

// اولویت انتخاب‌شدهٔ کاربر بر تاریخ غلبه دارد؛ داخل هر سطح، سررسید قدیمی‌تر
// (از جمله overdue) جلوتر است و id ترتیب را در صفحه‌بندی پایدار می‌کند.
const recallOrder = sql<number>`case ${recalls.priority}
  when 'urgent' then 0
  when 'high' then 1
  else 2
end`

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { pageSize, offset } = parsePaging(params)
  const parsedFilters = parseRecallListFilters(params)
  if (!parsedFilters.success) return jsonError(400, parsedFilters.error)
  const filters = parsedFilters.data

  // week = هر روزی از هفته موردنظر؛ پیش‌فرض هفته جاری (شنبه‌مبنا)
  const week = weekWindow(params.get("week") ?? toIsoDateOnly(new Date()))
  if (!week) return jsonError(400, "پارامتر هفته نامعتبر است (YYYY-MM-DD)")

  // صفِ «تماس‌های بازاریابی» صفحه‌بندیِ شماره‌ای ندارد (صف است نه فهرست) ولی
  // بعد از یک ورودِ گروهیِ پانصدتایی منشی تا تمام‌نکردنِ پنجاه‌تای اول هیچ راهی
  // به بقیه نداشت. دکمهٔ «۵۰ تای بعدی» همین سقف را بالا می‌برد و همان یک
  // درخواستِ موجود را دوباره می‌زند — بی‌حالتِ صفحه، بی‌پرشِ ردیف
  const marketingLimit = parseLimit(params, "marketingLimit", MARKETING_PAGE, MARKETING_MAX)

  const sharedWhere = recallListFilterWhere(filters, session)

  // دید نقش «لاین» مثل تاریخچه: مبنا مالکیت بیمار (origin_line).
  // بررسی هفتگی پیش‌فرض فقط باز/موکول است؛ includeClosed یا state صریح بسته را هم می‌آورد.
  const weeklyWhere = and(
    gte(recalls.dueDate, week.from),
    lt(recalls.dueDate, week.to),
    sharedWhere,
    weeklyOpenStateDefault(filters)
      ? inArray(recalls.state, [...OPEN_RECALL_STATES])
      : undefined,
  )

  const result = await withTenant(session.tid, async (tx) => {
    const base = () =>
      tx
        .select({
          id: recalls.id,
          patientId: recalls.patientId,
          patientName: patients.name,
          patientCode: patients.code,
          patientPhone: patients.phone,
          originLineId: patients.originLineId,
          originLineName: lines.name,
          serviceId: services.id,
          serviceName: services.name,
          kind: recalls.kind,
          dueDate: recalls.dueDate,
          state: recalls.state,
          priority: recalls.priority,
          assigneeId: recalls.assigneeId,
          assigneeName: assignedUsers.name,
          resolution: recalls.resolution,
          ...recallLatestSmsFields(),
        })
        .from(recalls)
        .innerJoin(patients, eq(patients.id, recalls.patientId))
        .leftJoin(lines, eq(lines.id, patients.originLineId))
        .leftJoin(records, eq(records.id, recalls.serviceRecordId))
        .leftJoin(services, eq(services.id, records.serviceId))
        .leftJoin(
          assignedUsers,
          and(eq(assignedUsers.id, recalls.assigneeId), eq(assignedUsers.tenantId, session.tid)),
        )
        .where(weeklyWhere)
    const rows = await base()
      .orderBy(asc(recallOrder), asc(recalls.dueDate), asc(recalls.id))
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx
      .select({ n: count() })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .leftJoin(records, eq(records.id, recalls.serviceRecordId))
      .leftJoin(services, eq(services.id, records.serviceId))
      .where(weeklyWhere)
    // «نزدیک» مستقل از هفتهٔ انتخاب‌شده است: منشی باید هر بار صفحه را باز
    // می‌کند ببیند تا `۷` روز آینده چه کسی سررسید ترمیم یا تزریق دوم دارد،
    // بدون اینکه بین هفته‌ها بگردد. سررسیدگذشتهٔ باز هم همین‌جاست تا گم نشود.
    const horizon = new Date(Date.now() + RECALL_LEAD_DAYS * 86_400_000)
    const upcomingWhere = and(
      lt(recalls.dueDate, horizon),
      inArray(recalls.state, [...OPEN_RECALL_STATES]),
      sharedWhere,
    )
    const upcoming = await tx
      .select({
        id: recalls.id,
        patientId: recalls.patientId,
        patientName: patients.name,
        patientCode: patients.code,
        patientPhone: patients.phone,
        originLineId: patients.originLineId,
        originLineName: lines.name,
        serviceId: services.id,
        serviceName: services.name,
        kind: recalls.kind,
        dueDate: recalls.dueDate,
        state: recalls.state,
        priority: recalls.priority,
        assigneeId: recalls.assigneeId,
        assigneeName: assignedUsers.name,
        ...recallLatestSmsFields(),
      })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .leftJoin(lines, eq(lines.id, patients.originLineId))
      .leftJoin(records, eq(records.id, recalls.serviceRecordId))
      .leftJoin(services, eq(services.id, records.serviceId))
      .leftJoin(
        assignedUsers,
        and(eq(assignedUsers.id, recalls.assigneeId), eq(assignedUsers.tenantId, session.tid)),
      )
      .where(upcomingWhere)
      .orderBy(asc(recallOrder), asc(recalls.dueDate), asc(recalls.id))
      .limit(50)
    const [upcomingTotals] = await tx
      .select({ n: count() })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .leftJoin(records, eq(records.id, recalls.serviceRecordId))
      .leftJoin(services, eq(services.id, records.serviceId))
      .where(upcomingWhere)

    const recallIds = [...new Set([...rows, ...upcoming].map((row) => row.id))]
    const latestEvents = recallIds.length
      ? await tx
          .selectDistinctOn([events.recallId], {
            recallId: events.recallId,
            kind: events.kind,
            outcome: events.outcome,
            createdAt: events.createdAt,
          })
          .from(events)
          .where(inArray(events.recallId, recallIds))
          .orderBy(events.recallId, desc(events.createdAt), desc(events.id))
      : []
    const latestByRecall = new Map(latestEvents.map((event) => [event.recallId, event]))
    const decorate = <T extends { id: string; originLineId: string | null }>(items: T[]) =>
      items.map((item) => {
        const latest = latestByRecall.get(item.id)
        return {
          ...item,
          canWrite: canWriteOwner(session, item.originLineId),
          lastEventKind: latest?.kind ?? null,
          lastOutcome: latest?.outcome ?? null,
          lastEventAt: latest?.createdAt.toISOString() ?? null,
        }
      })

    const assigneeRows = await tx
      .select({
        id: schema.users.id,
        name: schema.users.name,
        role: schema.users.role,
        lineId: schema.users.lineId,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.tenantId, session.tid),
          eq(schema.users.active, true),
          session.role === "line"
            ? session.uid
              ? eq(schema.users.id, session.uid)
              : sql`false`
            : undefined,
        ),
      )
      .orderBy(asc(schema.users.name), schema.users.id)

    // فیلترِ خواندن با فهرست مجازِ واگذاری یکی نیست: مسئول غیرفعال و خدمت
    // بایگانی‌شدهٔ یک پیگیری قابل‌دیدن هم باید قابل انتخاب باشند. فقط گزینه‌های
    // مرجع‌شده در پیگیری‌های قابل‌دیدن، مستقل از هفته/فیلتر جاری، برمی‌گردند.
    const optionScope = recallListFilterWhere({}, session)
    const ownerLineRows = await tx
      .selectDistinct({ id: lines.id, name: lines.name })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .innerJoin(lines, and(eq(lines.id, patients.originLineId), eq(lines.tenantId, session.tid)))
      .where(optionScope)
      .orderBy(asc(lines.name), asc(lines.id))

    const serviceRows = await tx
      .selectDistinct({ id: services.id, name: services.name })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .innerJoin(records, eq(records.id, recalls.serviceRecordId))
      .innerJoin(services, and(eq(services.id, records.serviceId), eq(services.tenantId, session.tid)))
      .where(optionScope)
      .orderBy(asc(services.name), asc(services.id))

    const filterAssignees = await tx
      .selectDistinct({ id: assignedUsers.id, name: assignedUsers.name })
      .from(recalls)
      .innerJoin(patients, eq(patients.id, recalls.patientId))
      .innerJoin(assignedUsers, and(eq(assignedUsers.id, recalls.assigneeId), eq(assignedUsers.tenantId, session.tid)))
      .where(optionScope)
      .orderBy(asc(assignedUsers.name), asc(assignedUsers.id))

    /**
     * «تماس‌های در انتظار» — همان سرنخ‌های باز، بدون اینکه کلمهٔ «سرنخ» جایی
     * دیده شود. از `v1.28` دو منبع دارد: کمپینِ فروش، و معرفیِ نقشِ `line`.
     *
     * چرا اینجا و نه `GET /leads`: منشی نقشِ بازاریابی ندارد و قرار هم نیست
     * بگیرد. این‌جا فقط چیزی می‌بیند که باید زنگ بزند — نام، شماره، یادداشتِ
     * فروش، و اینکه از کدام کمپین آمده.
     *
     * ⚠️ `note` عمداً هست، برخلافِ `GET /leads` که از `v1.22` آن را برمی‌دارد:
     * آنجا یادداشتِ آزادِ کارشناس در هیچ ردیفی رندر نمی‌شد، اینجا **خودِ پیام
     * است** («از پیج پرسیده، برای لیزر وقت می‌خواهد»). بدون آن منشی نمی‌داند
     * دربارهٔ چه زنگ بزند.
     *
     * نقشِ `line` این را نمی‌بیند: بازاریابیِ کلینیک مالِ لاین نیست.
     *
     * ⚠️ `isHumanManager` نه `role === "management"`: نشستِ توکن `baryon` هم
     * نقشِ `management` می‌گیرد، پس با چکِ ساده یک مصرف‌کنندهٔ خودکارِ بیرونی
     * یادداشتِ آزادِ فروش را می‌گرفت — که در کلینیک می‌تواند دادهٔ سلامت باشد
     * (یافتهٔ بازبینی امنیتی، `v1.24`). این بخش برای **آدمِ پشتِ میز** است.
     */
    const marketing =
      isHumanManager(session) || (session.role === "secretary" && session.uid !== null)
        ? await tx
            .select({
              id: leads.id,
              name: leads.name,
              phone: leads.phone,
              note: leads.note,
              status: leads.status,
              campaignName: campaigns.name,
              // معرفیِ لاین کمپین ندارد؛ چیزی که منشی لازم دارد «برای کدام
              // لاین است» است، وگرنه نمی‌داند نوبت را با چه کسی بگذارد
              lineName: lines.name,
            })
            .from(leads)
            .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
            .leftJoin(lines, eq(lines.id, leads.lineId))
            .where(and(inArray(leads.status, [...OPEN_LEAD_STATUS]), eq(leads.forReception, true)))
            .orderBy(asc(leads.createdAt), leads.id)
            .limit(marketingLimit)
        : []
    const [marketingTotals] =
      marketing.length === marketingLimit
        ? await tx
            .select({ n: count() })
            .from(leads)
            // همان شرطِ فهرست، وگرنه «۵۰ از ۳۰۰» می‌گفت درحالی‌که فقط ۵۰ تا
            // سپرده شده — شمارش باید همان چیزی را بشمارد که نشان می‌دهد
            .where(and(inArray(leads.status, [...OPEN_LEAD_STATUS]), eq(leads.forReception, true)))
        : [{ n: marketing.length }]

    return {
      rows: decorate(rows),
      upcoming: decorate(upcoming),
      upcomingTotal: upcomingTotals?.n ?? 0,
      marketing,
      marketingTotal: marketingTotals?.n ?? 0,
      assignees: assigneeRows.map((user) => ({
        ...user,
        isCurrent: user.id === session.uid,
      })),
      filterOptions: {
        ownerLines: ownerLineRows,
        services: serviceRows,
        assignees: filterAssignees,
      },
      leadDays: RECALL_LEAD_DAYS,
      total: totals?.n ?? 0,
      from: week.from.toISOString(),
      to: week.to.toISOString(),
    }
  })
  return NextResponse.json(result)
},
// فهرست صریح، همان `POST /recalls/[id]/resolve` — **رفتار امروز را عوض
// نمی‌کند** (هر چهار نقش از قبل هم می‌رسیدند)، ولی نقشِ تازه‌ای که فردا اضافه
// شود دیگر خودکار مجوز نمی‌گیرد (`fail-closed`). صفِ بازاریابیِ داخلِ همین
// پاسخ گاردِ باریک‌ترِ خودش را دارد و دست نخورده.
["management", "secretary", "sales", "line"])
