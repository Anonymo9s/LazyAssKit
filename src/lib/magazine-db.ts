// پل دیتابیس مسیرهای `scope=magazine` — نگاشت لاین، شکل پاسخ بیرونی، فیلتر وضعیت.
import { and, eq, gt, isNull, lte, or, type SQL } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "./api-utils"
import { effectiveArticleStatus, type ArticleStatus } from "./article"

const articles = schema.articles
const lines = schema.serviceLines

/** ستون‌های مشترک فهرست و پاسخ ویرایش — متن مقاله عمداً نیست (حجم) */
export const articleColumns = {
  id: articles.id,
  slug: articles.slug,
  title: articles.title,
  excerpt: articles.excerpt,
  status: articles.status,
  publishAt: articles.publishAt,
  seo: articles.seo,
  views: articles.views,
  ctaClicks: articles.ctaClicks,
  lineCode: lines.code,
}

type ArticleRow = {
  id: string
  slug: string
  title: string
  excerpt: string | null
  status: ArticleStatus
  publishAt: Date | null
  seo: unknown
  views: number
  ctaClicks: number
  lineCode: string | null
}

/** پاسخ بیرونی snake_case است تا با بدنهٔ درخواست §3 یکدست بماند */
export function toExternalArticle(row: ArticleRow, now: Date = new Date()) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    service_line_code: row.lineCode,
    status: effectiveArticleStatus(row.status, row.publishAt, now),
    publish_at: row.publishAt?.toISOString() ?? null,
    seo: row.seo,
    views: row.views,
    cta_clicks: row.ctaClicks,
  }
}

/**
 * فیلتر `?status=` روی وضعیت **مؤثر**، نه ستون خام؛ وگرنه مقاله‌ای که زمان انتشارش
 * گذشته در پاسخ `published` است ولی در فهرست `?status=published` پیدا نمی‌شود.
 */
export function articleStatusFilter(status: ArticleStatus, now: Date): SQL | undefined {
  if (status === "draft") return eq(articles.status, "draft")
  if (status === "published") {
    return or(
      eq(articles.status, "published"),
      and(eq(articles.status, "scheduled"), lte(articles.publishAt, now)),
    )
  }
  return and(
    eq(articles.status, "scheduled"),
    or(isNull(articles.publishAt), gt(articles.publishAt, now)),
  )
}

/** حرف لاین به شناسه؛ کد ناموجود یعنی خطای روشن، نه `null` خاموش (KICKOFF فاز ۵) */
export async function resolveLineCode(
  tx: Tx,
  code: string | null | undefined,
): Promise<string | null> {
  if (code === undefined || code === null) return null
  const [line] = await tx
    .select({ id: lines.id })
    .from(lines)
    .where(eq(lines.code, code))
    .limit(1)
  if (!line) throw new HttpError(400, `لاین با کد «${code}» پیدا نشد`)
  return line.id
}
