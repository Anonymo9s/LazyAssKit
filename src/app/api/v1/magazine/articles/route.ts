// CONTRACTS §3 — scope=magazine؛ مصرف‌کننده: سشن `magazine-engine`.
import { count, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, parsePaging } from "@/lib/api-utils"
import { magazineUrl, type ArticleStatus } from "@/lib/article"
import { logAudit } from "@/lib/audit"
import {
  articleColumns,
  articleStatusFilter,
  resolveLineCode,
  toExternalArticle,
} from "@/lib/magazine-db"
import { isUniqueViolation } from "@/lib/patient-code"
import { magazineArticleCreateSchema } from "@/lib/schemas"
import { withToken } from "@/lib/token-auth"

const articles = schema.articles
const lines = schema.serviceLines
const tenants = schema.tenants

const STATUSES: ArticleStatus[] = ["draft", "scheduled", "published"]

/** `GET /magazine/articles?status=` — وضعیت مؤثر، نه ستون خام */
export const GET = withToken(async (request, { token }) => {
  const params = new URL(request.url).searchParams
  const { page, pageSize, offset } = parsePaging(params)

  const status = params.get("status")
  if (status && !STATUSES.includes(status as ArticleStatus)) {
    return jsonError(400, "وضعیت نامعتبر است")
  }
  const now = new Date()
  const where = status ? articleStatusFilter(status as ArticleStatus, now) : undefined

  const result = await withTenant(token.tid, async (tx) => {
    const rows = await tx
      .select(articleColumns)
      .from(articles)
      .leftJoin(lines, eq(lines.id, articles.serviceLineId))
      .where(where)
      // `nulls last` صریح: پیش‌فرض پستگرس برای نزولی `nulls first` است و
      // پیش‌نویس‌های بی‌تاریخ سر فهرست می‌نشستند
      .orderBy(sql`${articles.publishAt} desc nulls last`, articles.id)
      .limit(pageSize)
      .offset(offset)
    const [totals] = await tx.select({ n: count() }).from(articles).where(where)
    return {
      items: rows.map((row) => toExternalArticle(row, now)),
      total: totals?.n ?? 0,
      page,
      page_size: pageSize,
    }
  })
  return NextResponse.json(result)
}, "magazine")

/** `POST /magazine/articles` → `201 {id, url}`؛ طبق §3 وضعیت همیشه `scheduled` است */
export const POST = withToken(async (request, { token }) => {
  const parsed = magazineArticleCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data

  try {
    const result = await withTenant(token.tid, async (tx) => {
      const serviceLineId = await resolveLineCode(tx, body.service_line_code)

      const [inserted] = await tx
        .insert(articles)
        .values({
          tenantId: token.tid,
          slug: body.slug,
          title: body.title,
          bodyMd: body.body_md,
          excerpt: body.excerpt ?? null,
          serviceLineId,
          status: "scheduled",
          publishAt: new Date(body.publish_at),
          seo: body.seo ?? {},
        })
        .returning({ id: articles.id, slug: articles.slug })

      // پایهٔ نشانی از config همین مستأجر می‌آید (RLS فقط ردیف خودش را می‌دهد)
      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)

      // متن مقاله عمداً در diff نیست — دویست‌کیلوبایت متن در هر ردیف حسابرسی
      await logAudit(tx, { tid: token.tid, uid: null }, {
        action: "create",
        entity: "article",
        entityId: inserted.id,
        diff: {
          slug: body.slug,
          title: body.title,
          status: "scheduled",
          publishAt: body.publish_at,
          serviceLineCode: body.service_line_code ?? null,
          token: token.name,
        },
      })
      return { id: inserted.id, url: magazineUrl(tenant?.config, inserted.slug) }
    })
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    // اسلاگ per-مستأجر یکتاست (قید فاز ۰) — برخورد یعنی مقاله‌ای با همین نشانی هست
    if (isUniqueViolation(error)) return jsonError(409, "مقاله‌ای با همین اسلاگ وجود دارد")
    throw error
  }
}, "magazine")
