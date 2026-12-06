// دفتر حسابرسی، سمتِ خواندن — «این پرداخت را چه کسی ثبت کرد» تا حالا فقط با
// `psql` جواب داشت. فقط مدیریت می‌خواند؛ نوشتن همچنان فقط از `logAudit` است و
// این مسیر هیچ ردیفی را دست نمی‌زند.
import { and, count, desc, eq, gte, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, parsePaging, withAuth } from "@/lib/api-utils"
import { logBulkRead } from "@/lib/audit"
import { tehranMidnight } from "@/lib/date"

const logs = schema.auditLogs
const users = schema.users

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** مرز روز به `Date`؛ فرمتِ درست ولی تقویمِ غلط (`2026-13-40`) هم `400` بدهد نه `500` */
function dayStart(value: string | null): Date | null | "bad" {
  if (!value) return null
  if (!ISO_DATE.test(value)) return "bad"
  const d = tehranMidnight(value)
  return Number.isNaN(d.getTime()) ? "bad" : d
}

export const GET = withAuth(async (request, { session }) => {
  const params = new URL(request.url).searchParams
  const { page, pageSize, offset } = parsePaging(params)

  // `eq` پارامتری است؛ سقف طول فقط برای اینکه ورودیِ عجیب کوئریِ بی‌دلیل نسازد
  const entity = params.get("entity")?.trim().slice(0, 64) || null
  const entityId = params.get("entityId")
  if (entityId && !z.uuid().safeParse(entityId).success)
    return jsonError(400, "شناسهٔ موجودیت نامعتبر است")
  const user = params.get("user")
  if (user && !z.uuid().safeParse(user).success) return jsonError(400, "کاربر نامعتبر است")

  // مرز نیمه‌شب تهران، مثل بقیهٔ هسته؛ «تا» شاملِ خودِ روز است
  const from = dayStart(params.get("from"))
  const toEnd = dayStart(params.get("to"))
  if (from === "bad" || toEnd === "bad") return jsonError(400, "تاریخ نامعتبر است")
  if (toEnd) toEnd.setUTCDate(toEnd.getUTCDate() + 1)

  const where = and(
    entity ? eq(logs.entity, entity) : undefined,
    entityId ? eq(logs.entityId, entityId) : undefined,
    user ? eq(logs.userId, user) : undefined,
    from ? gte(logs.at, from) : undefined,
    toEnd ? lt(logs.at, toEnd) : undefined,
  )

  // ponytail: جدول روی `at` ایندکس ندارد و مرتب‌سازی اسکنِ مستأجر است؛ اگر با
  // بزرگ‌شدن دفتر کند شد، ایندکس `(tenant_id, at)` در migration بعدی
  const result = await withTenant(session.tid, async (tx) => {
    const rows = await tx
      .select({
        id: logs.id,
        at: logs.at,
        action: logs.action,
        entity: logs.entity,
        entityId: logs.entityId,
        diff: logs.diff,
        userId: logs.userId,
        userName: users.name,
      })
      .from(logs)
      .leftJoin(users, eq(users.id, logs.userId))
      .where(where)
      .orderBy(desc(logs.at), logs.id)
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx.select({ n: count() }).from(logs).where(where)
    // خواندنِ خودِ دفتر هم ردی می‌گذارد (یافتهٔ بازبینی): `diff` نام و شمارهٔ
    // ماسک‌شدهٔ بیمار دارد، پس ورق‌زدنِ انبوهش برداشتِ انبوه است. آستانه و
    // قاعده همان `logBulkRead` — صفحهٔ کوچک ثبت نمی‌شود.
    await logBulkRead(tx, session, "audit_log", {
      page,
      pageSize,
      total: totals?.n ?? 0,
      filtered: Boolean(entity || entityId || user || from || toEnd),
    })
    return { rows, total: totals?.n ?? 0, page, pageSize }
  })
  return NextResponse.json(result)
}, ["management"])
