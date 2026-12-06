// ورودِ گروهیِ شماره‌ها — کارِ اصلیِ فروش بعد از هر کمپین.
//
// چرا مسیر جدا و نه `POST /leads` با آرایه: پاسخ اینجا **گزارش** است نه ردیف.
// «۱۲ تا اضافه شد، ۳ نفر از قبل بیمارند، ۲ تکراری» چیزی است که کاربر باید
// ببیند، و در قالبِ `201` با یک ردیف جا نمی‌شود.
import { and, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { toPersianDigits } from "@/lib/digits"
import {
  assertLeadRefs,
  MARKETING_ROLES,
  OPEN_LEAD_STATUS,
  parseLeadLines,
} from "@/lib/marketing"
import { sessionRequests } from "@/lib/rate-limit"
import { leadBulkSchema } from "@/lib/schemas"

const leads = schema.leads
const patients = schema.patients

/** بیش از این در یک تراکنش، هم قفل طولانی است هم گزارشش خوانده نمی‌شود */
const MAX_ROWS = 500

/**
 * سقفِ اختصاصیِ این مسیر. ده بار در دقیقه یعنی تا پنج‌هزار ردیف — بالاتر از هر
 * کارِ دستیِ واقعی (هر `paste` یک فهرست است، نه ده تا) و پایین‌تر از حلقه‌ای
 * که می‌خواهد جدول را پر کند.
 */
const MAX_PER_MINUTE = 10
const MINUTE_MS = 60_000

export const POST = withAuth(async (request, { session }) => {
  // سقفِ عمومیِ نشست ۳۰۰ در دقیقه است، ولی هر درخواستِ اینجا تا ۵۰۰ ردیف
  // می‌نویسد — ضربدرِ بزرگی که آن سقف نمی‌بیند. کلید از `uid` می‌آید (برای
  // توکن از `tid`)، پس کران‌دار است و مهاجم کلید تازه نمی‌سازد.
  // پیش از تجزیهٔ بدنه، وگرنه سقف بعد از کارِ سنگین می‌افتد
  if (sessionRequests.hit(`leads-bulk:${session.uid ?? session.tid}`, MAX_PER_MINUTE, MINUTE_MS)) {
    // `Retry-After` مثل سقفِ عمومی در `withAuth` — بدونش کلاینت فقط می‌داند
    // «نه»، نمی‌داند «کِی دوباره»
    const response = jsonError(
      429,
      `هر دقیقه حداکثر ${toPersianDigits(String(MAX_PER_MINUTE))} ورود گروهی — کمی بعد دوباره بفرست`,
    )
    response.headers.set("Retry-After", "60")
    return response
  }

  const parsed = leadBulkSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  const { rows: parsedRows, invalid, invalidCount } = parseLeadLines(body.text)
  if (!parsedRows.length) {
    return jsonError(400, "هیچ شمارهٔ موبایلِ درستی در این فهرست نبود")
  }
  if (parsedRows.length > MAX_ROWS) {
    // رقم فارسی مثل بقیهٔ پیام‌های کاربر («بازه فقط ۷ یا ۳۰ یا ۹۰ روز است»)
    return jsonError(400, `هر بار حداکثر ${toPersianDigits(String(MAX_ROWS))} شماره — فهرست را تکه کن`)
  }

  // تکراریِ خودِ متن: اولین بار می‌ماند، بقیه فقط شمرده می‌شوند
  const seen = new Set<string>()
  const duplicate: string[] = []
  const unique = parsedRows.filter((r) => {
    if (seen.has(r.phone)) {
      duplicate.push(r.phone)
      return false
    }
    seen.add(r.phone)
    return true
  })

  try {
    const result = await withTenant(session.tid, async (tx) => {
      await assertLeadRefs(tx, { campaignId: body.campaignId })
      const phones = [...seen]

      // هر دو چک یک‌جا و نه ردیف‌به‌ردیف: ۵۰۰ رفت‌وبرگشت به پایگاه داده
      // همان کاری است که سقف نرخ برای جلوگیری از آن هست
      const alreadyPatient = new Set(
        (
          await tx
            .select({ phone: patients.phone })
            .from(patients)
            .where(inArray(patients.phone, phones))
        ).flatMap((r) => (r.phone ? [r.phone] : [])),
      )
      // سرنخِ **باز**، نه هر سرنخی: شماره‌ای که قبلاً سرد شده حقِ شانس دوم
      // دارد — کمپینِ تازه با کمپینِ پارسال یکی نیست
      const alreadyOpen = new Set(
        (
          await tx
            .select({ phone: leads.phone })
            .from(leads)
            .where(and(inArray(leads.phone, phones), inArray(leads.status, [...OPEN_LEAD_STATUS])))
        ).flatMap((r) => (r.phone ? [r.phone] : [])),
      )

      const skippedPatient: string[] = []
      const skippedOpen: string[] = []
      const fresh = unique.filter((r) => {
        if (alreadyPatient.has(r.phone)) {
          skippedPatient.push(r.phone)
          return false
        }
        if (alreadyOpen.has(r.phone)) {
          skippedOpen.push(r.phone)
          return false
        }
        return true
      })

      if (fresh.length) {
        await tx.insert(leads).values(
          fresh.map((r) => ({
            tenantId: session.tid,
            name: r.name,
            phone: r.phone,
            source: body.source,
            campaignId: body.campaignId ?? null,
            note: body.note ?? null,
            // صاحب عمداً خالی: این فهرست کارِ منشی است نه کارشناسِ ثبت‌کننده
            ownerUserId: null,
          })),
        )
      }

      // یک ردیفِ `audit` برای کلِ عملیات، نه ۵۰۰ تا. `entityId` خالی است چون
      // این رخداد یک ردیفِ مشخص نیست؛ شمارش‌ها خودشان ردِ کار را می‌دهند
      await logAudit(tx, session, {
        action: "create",
        entity: "lead",
        diff: {
          bulk: fresh.length,
          source: body.source,
          campaignId: body.campaignId ?? null,
          skippedPatient: skippedPatient.length,
          skippedOpen: skippedOpen.length,
          duplicate: duplicate.length,
          invalid: invalidCount,
        },
      })

      // شمارش برمی‌گردد نه خودِ شماره‌ها: رابط فقط عدد را رندر می‌کند، و آرایهٔ
      // خام دقیقاً می‌گفت کدام‌یک از این پانصد نفر بیمارِ این کلینیک‌اند —
      // افشای عضویت در یک مرکز درمانی (یافتهٔ بازبینی)
      return { created: fresh.length, skippedPatient: skippedPatient.length, skippedOpen: skippedOpen.length }
    })

    return NextResponse.json(
      { ...result, duplicate: duplicate.length, invalid, invalidCount, parsed: parsedRows.length },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, [...MARKETING_ROLES])
