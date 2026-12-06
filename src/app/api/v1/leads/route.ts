// سرنخ‌ها — کسانی که هنوز بیمار نیستند (`CONTRACTS v1.19`).
//
// فهرست با فیلترِ وضعیت و منبع و کمپین و صاحب، و ساخت سرنخ تازه. تبدیل به بیمار
// عمداً اینجا نیست: `POST /leads/:id/convert` تنها راهِ رسیدن به `won` است.
import { and, count, desc, eq, ilike, inArray, isNull, or } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { leadSource, leadStatus } from "@/db/schema"
import { HttpError, jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { logAudit, logBulkRead } from "@/lib/audit"
import { normalizePhone, storablePhone, toLatinDigits } from "@/lib/digits"
import {
  assertLeadRefs,
  leadListColumns,
  MARKETING_ROLES,
  narrowLeadForLine,
  NOTE_MAX,
  referralNote,
  OPEN_LEAD_STATUS,
  openLeadByPhone,
  patientByPhone,
} from "@/lib/marketing"
import { leadCreateSchema } from "@/lib/schemas"

const leads = schema.leads
const campaigns = schema.campaigns
const services = schema.serviceCatalog
const users = schema.users

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { page, pageSize, offset } = parsePaging(params)

  // `open` یک وضعیت نیست، سه‌تاست: «هنوز زنگ نخورده یا کارش تمام نشده». صفحهٔ
  // `/leads` از `v1.24` همین را پیش‌فرض نشان می‌دهد، پس همان‌جا که فیلتر خوانده
  // می‌شود ترجمه می‌شود نه با سه درخواست جدا
  const status = params.get("status")
  if (status && status !== "open" && !(leadStatus.enumValues as readonly string[]).includes(status)) {
    return jsonError(400, "وضعیت نامعتبر است")
  }
  const source = params.get("source")
  if (source && !(leadSource.enumValues as readonly string[]).includes(source)) {
    return jsonError(400, "منبع نامعتبر است")
  }
  const campaign = params.get("campaign")
  if (campaign && !z.uuid().safeParse(campaign).success) return jsonError(400, "کمپین نامعتبر است")
  const owner = params.get("owner")
  // `me` تا رابط مجبور نشود شناسهٔ کاربر را از سرور بگیرد و در نوار نشانی
  // بگذارد؛ نشستِ توکن `baryon` کاربر ندارد، پس آن‌جا فیلتر بی‌معناست
  if (owner === "me" && !session.uid) return jsonError(400, "این نشست کاربر ندارد")
  if (owner && owner !== "none" && owner !== "me" && !z.uuid().safeParse(owner).success) {
    return jsonError(400, "کارشناس فروش نامعتبر است")
  }

  // سقفِ طول: `ilike` با wildcard پیشرو روی ستون بی‌ایندکس اسکن کامل است و این
  // مسیر سقف نرخ ندارد
  const q = params.get("q")?.trim().slice(0, 64)
  const digits = q ? normalizePhone(toLatinDigits(q)) : ""
  // `%` و `_` در `ilike` معنای wildcard دارند و باید escape شوند
  const esc = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
  const where = and(
    status === "open"
      ? inArray(leads.status, [...OPEN_LEAD_STATUS])
      : status
        ? eq(leads.status, status as (typeof leadStatus.enumValues)[number])
        : undefined,
    source ? eq(leads.source, source as (typeof leadSource.enumValues)[number]) : undefined,
    campaign ? eq(leads.campaignId, campaign) : undefined,
    // `none` یعنی «هنوز به کسی نرسیده» — همان فهرستی که سرپرست فروش می‌خواهد
    owner === "none"
      ? isNull(leads.ownerUserId)
      : owner === "me"
        ? eq(leads.ownerUserId, session.uid!)
        : owner
          ? eq(leads.ownerUserId, owner)
          : undefined,
    // شرطِ تلفن فقط وقتی رقمی مانده باشد: `normalizePhone("-")` رشتهٔ خالی
    // می‌دهد و الگوی `%%` یعنی «هر سرنخی که تلفن دارد» — کاربر فکر می‌کند
    // فیلتر کرده و کلِ بانک برمی‌گردد
    q
      ? digits
        ? or(ilike(leads.name, `%${esc(q)}%`), ilike(leads.phone, `%${esc(digits)}%`))
        : ilike(leads.name, `%${esc(q)}%`)
      : undefined,
  )

  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select(leadListColumns)
      .from(leads)
      .leftJoin(campaigns, eq(campaigns.id, leads.campaignId))
      .leftJoin(services, eq(services.id, leads.serviceId))
      .leftJoin(users, eq(users.id, leads.ownerUserId))
      .where(where)
      .orderBy(desc(leads.createdAt), leads.id)
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx.select({ n: count() }).from(leads).where(where)
    const total = totals?.n ?? 0
    await logBulkRead(tx, session, "lead", { page, pageSize, total, filtered: !!q })
    return { rows, total, page, pageSize }
  })
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, [...MARKETING_ROLES])

export const POST = withAuth(async (request, { session }) => {
  const parsed = leadCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const rawBody = parsed.data

  try {
    // نقشِ `line` این مسیر را فقط برای معرفی دارد؛ منطقِ تنگ‌کردنِ میدان و
    // دلیلش در `narrowLeadForLine` است (تست دارد).
    // **داخلِ `try`** چون `HttpError` پرتاب می‌کند (معرفیِ بی‌شماره) و بیرون از
    // آن به `500`ِ بی‌پیام تبدیل می‌شد — با اجرا دیده شد، نه با خواندنِ کد.
    const body = session.role === "line" ? narrowLeadForLine(rawBody) : rawBody
    const row = await withTenant(session.tid, async (tx) => {
      await assertLeadRefs(tx, body)
      /**
       * همان صافیِ `POST /leads/bulk`، اینجا هم.
       *
       * بدون آن دو سرنخِ **باز** با یک شماره ممکن بود، و `openLeadByPhone`
       * فقط تازه‌ترین را می‌بندد — قدیمی برای همیشه در «تماس‌های بازاریابی»
       * می‌ماند، منشی «پرونده بساز» را می‌زند و یک **پروندهٔ بیمارِ دوم** با
       * همان نام و شماره ساخته می‌شود (روی `patients.phone` یکتایی نیست).
       * یافتهٔ بازبینی، `v1.24`.
       */
      const phone = body.phone ? storablePhone(body.phone) : null
      /**
       * صافیِ **بیمارِ** `bulk` هم این‌جا (`patientByPhone`) — بدون آن، شمارهٔ
       * بیمارِ موجود از درِ تکی سرنخِ تازه می‌شد و بعد پروندهٔ دوم
       * (یافتهٔ بازبینی). مثل `bulk`، چکِ بیمار قبل از چکِ سرنخِ باز.
       *
       * نقشِ `line` **عمداً معاف است**، به همان دو دلیلِ `409`ِ پایین:
       * ۱. اوراکل — این نقش همهٔ بیماران را نمی‌بیند و تفاوتِ `409` و `201`
       *    عضویتِ شماره در کلینیک را لو می‌داد (قرارِ `v1.28`: پاسخ به `line`
       *    همیشه `201` است و چیزی دربارهٔ وجودِ شماره نمی‌گوید).
       * ۲. بن‌بست — معرفیِ بیمارِ موجود کارِ واقعی است و باید به صفِ منشی
       *    برسد. پروندهٔ دوم از این معرفی ساخته نمی‌شود: `convert` همان گارد
       *    را دارد و به پروندهٔ موجود **وصل** می‌کند.
       */
      if (session.role !== "line" && (await patientByPhone(tx, session, phone))) {
        throw new HttpError(409, "این شماره از قبل پروندهٔ بیمار دارد")
      }
      const existing = await openLeadByPhone(tx, phone)
      if (existing) {
        /**
         * برای نقشِ `line` این `409` **دو** مشکل داشت و هر دو با یک کار حل
         * می‌شود:
         *
         * ۱. اوراکل بود. `GET /leads` عمداً برای این نقش بسته است، ولی تفاوتِ
         *    `409` و `201` دقیقاً می‌گفت «این شماره در فهرستِ تماسِ کلینیک
         *    هست یا نه» — یعنی همان فهرست، شماره‌به‌شماره، قابل بازسازی بود.
         * ۲. بن‌بست بود. تکنسینِ لاینِ دوم که همان مراجع را با خدمتِ دیگری
         *    می‌دید، خطا می‌گرفت و یادداشت و لاینِ مقصدش دور ریخته می‌شد —
         *    و چون `GET /leads` ندارد، نه می‌دید نه می‌توانست اصلاح کند.
         *
         * پس معرفی روی سرنخِ بازِ موجود **رویداد** می‌نشاند و `201` برمی‌گردد:
         * منشی همان یک ردیف را با تاریخچه‌اش می‌بیند، و پاسخ دیگر چیزی دربارهٔ
         * وجود یا نبودِ شماره لو نمی‌دهد.
         */
        if (session.role === "line") {
          const line = referralNote(body)
          await tx.insert(schema.leadEvents).values({
            tenantId: session.tid,
            leadId: existing.id,
            kind: "note",
            note: line,
            createdBy: session.uid ?? null,
          })
          /**
           * رویداد برای تاریخچه است، ولی **منشی رویدادها را نمی‌بیند**:
           * `GET /leads/[id]` مالِ `MARKETING_ROLES` است و صفِ او فقط
           * `leads.note` را نشان می‌دهد. اگر حرفِ تکنسین فقط در رویداد بماند،
           * همان بن‌بستِ `409` است با یک قدم فاصله — ردیف هست ولی خالی.
           * پس روی `note` هم می‌نشیند، همان‌جا که منشی می‌خواند.
           */
          const merged = existing.note ? `${existing.note} | ${line}` : line
          await tx
            .update(leads)
            .set({
              note: merged.slice(0, NOTE_MAX),
              // لاینِ مقصد فقط وقتی پر می‌شود که خالی باشد — معرفیِ دوم
              // تصمیمِ فروش را بازنویسی نمی‌کند
              lineId: existing.lineId ?? body.lineId ?? null,
              updatedAt: new Date(),
            })
            .where(eq(leads.id, existing.id))
          await logAudit(tx, session, {
            action: "update",
            entity: "lead",
            entityId: existing.id,
            diff: { note: line },
          })
          // ⚠️ بدنه باید **دقیقاً** همان شکلِ شاخهٔ درج باشد (پایینِ همین تابع
          // برای `line` هم `{id}` برمی‌گرداند). با `merged: true` یا با اکوی
          // ردیف، هر دو شاخه `201` بودند ولی از هم تشخیص‌پذیر — یعنی همان
          // اوراکلِ `v1.28` از راهِ بدنه برمی‌گشت و تکنسین باز می‌توانست
          // شماره‌به‌شماره بفهمد کلینیک سرنخِ باز دارد یا نه (یافتهٔ بازبینی).
          return { id: existing.id }
        }
        throw new HttpError(409, "این شماره از قبل در فهرست تماس هست")
      }
      const [inserted] = await tx
        .insert(leads)
        .values({
          tenantId: session.tid,
          name: body.name,
          phone,
          source: body.source ?? "other",
          campaignId: body.campaignId ?? null,
          serviceId: body.serviceId ?? null,
          lineId: body.lineId ?? null,
          // نیامدنِ صاحب یعنی «مالِ خودم»: کسی که سرنخ را ثبت می‌کند صاحبش است،
          // وگرنه هر سرنخِ ثبت‌شده از رابط بی‌صاحب می‌ماند و کارت «عملکرد پرسنل
          // فروش» فقط یک ردیفِ «بدون کارشناس» می‌شود. صریح `null` فرستادن هنوز
          // ممکن است (سرنخِ استخر مشترک)
          ownerUserId: body.ownerUserId === undefined ? (session.uid ?? null) : body.ownerUserId,
          nextFollowUpAt: body.nextFollowUpAt ? new Date(body.nextFollowUpAt) : null,
          note: body.note ?? null,
          // پیش‌فرضِ ستون `false` است: شمارهٔ کمپین مالِ فروش می‌ماند تا خودش
          // تیک بزند. معرفیِ لاین از `narrowLeadForLine` با `true` می‌آید
          forReception: body.forReception ?? false,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "lead",
        entityId: inserted.id,
        diff: { ...body, phone: inserted.phone ?? undefined },
      })
      // نقشِ `line` فقط شناسه می‌گیرد — هم‌شکل با شاخهٔ ادغام بالا (ضدِ اوراکل).
      // بقیهٔ نقش‌ها ردیف کامل می‌گیرند: `GET /leads` را دارند و چیزی لو نمی‌رود.
      return session.role === "line" ? { id: inserted.id } : inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
},
// `line` فقط **می‌سازد** و آن هم فقط برای معرفی؛ `GET /leads` بالاتر همچنان
// `MARKETING_ROLES` است، یعنی تکنسین فهرستِ سرنخ‌ها را نمی‌بیند
[...MARKETING_ROLES, "line"])
