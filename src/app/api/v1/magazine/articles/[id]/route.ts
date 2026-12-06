// CONTRACTS §3 — `PATCH /magazine/articles/:id` (scope=magazine)
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { articleColumns, resolveLineCode, toExternalArticle } from "@/lib/magazine-db"
import { isUniqueViolation } from "@/lib/patient-code"
import { magazineArticlePatchSchema } from "@/lib/schemas"
import { withToken } from "@/lib/token-auth"

const articles = schema.articles
const lines = schema.serviceLines

export const PATCH = withToken<{ params: Promise<{ id: string }> }>(
  async (request, { params, token }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = magazineArticlePatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    try {
      const result = await withTenant(token.tid, async (tx) => {
        const values: Partial<typeof articles.$inferInsert> = { updatedAt: new Date() }
        if (body.slug !== undefined) values.slug = body.slug
        if (body.title !== undefined) values.title = body.title
        if (body.body_md !== undefined) values.bodyMd = body.body_md
        if (body.excerpt !== undefined) values.excerpt = body.excerpt ?? null
        if (body.seo !== undefined) values.seo = body.seo
        if (body.status !== undefined) values.status = body.status
        if (body.publish_at !== undefined) {
          values.publishAt = body.publish_at ? new Date(body.publish_at) : null
        }
        // `null` صریح یعنی «بدون لاین»؛ نیامدن کلید یعنی دست نزن
        if (body.service_line_code !== undefined) {
          values.serviceLineId = await resolveLineCode(tx, body.service_line_code)
        }

        const [updated] = await tx
          .update(articles)
          .set(values)
          .where(eq(articles.id, id))
          .returning({ id: articles.id })
        if (!updated) throw new HttpError(404, "مقاله پیدا نشد")

        await logAudit(tx, { tid: token.tid, uid: null }, {
          action: "update",
          entity: "article",
          entityId: id,
          // متن مقاله عمداً در diff نیست — فقط اینکه عوض شده
          diff: { ...body, body_md: body.body_md === undefined ? undefined : "[changed]", token: token.name },
        })

        const [row] = await tx
          .select(articleColumns)
          .from(articles)
          .leftJoin(lines, eq(lines.id, articles.serviceLineId))
          .where(eq(articles.id, id))
          .limit(1)
        return toExternalArticle(row)
      })
      return NextResponse.json(result)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      if (isUniqueViolation(error)) return jsonError(409, "مقاله‌ای با همین اسلاگ وجود دارد")
      throw error
    }
  },
  "magazine",
)
