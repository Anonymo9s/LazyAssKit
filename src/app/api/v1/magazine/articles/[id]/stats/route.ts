// CONTRACTS §3 — `GET /magazine/articles/:id/stats` (خوراک حلقه بازخورد magazine-engine)
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { articleStats } from "@/lib/article"
import { withToken } from "@/lib/token-auth"

const articles = schema.articles

export const GET = withToken<{ params: Promise<{ id: string }> }>(
  async (request, { params, token }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const [row] = await withTenant(token.tid, (tx) =>
      tx
        .select({
          views: articles.views,
          ctaClicks: articles.ctaClicks,
          readSecondsTotal: articles.readSecondsTotal,
        })
        .from(articles)
        .where(eq(articles.id, id))
        .limit(1),
    )
    if (!row) return jsonError(404, "مقاله پیدا نشد")

    return NextResponse.json(articleStats(row))
  },
  "magazine",
)
