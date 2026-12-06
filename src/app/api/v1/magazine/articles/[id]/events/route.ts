// ثبت رویداد آماری مقاله — تصمیم مالک (2026-08-08): همان `scope=magazine`،
// مسیر جدا و فقط-افزاینده، نه نوشتن دلخواه روی شمارنده‌ها.
import { eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { articleStats } from "@/lib/article"
import { magazineArticleEventsSchema } from "@/lib/schemas"
import { withToken } from "@/lib/token-auth"

const articles = schema.articles

/**
 * ثبت `audit` عمداً ندارد: این‌ها افزایش شمارنده‌اند و `diff` معناداری نمی‌سازند،
 * ولی حجمشان هم‌ردهٔ خواندن‌هاست — همان چیزی که مالک برای حسابرسی رد کرد.
 * سایت باید رویدادها را دسته‌ای بفرستد (سقف نرخ توکن: ۱۲۰ درخواست در دقیقه).
 */
export const POST = withToken<{ params: Promise<{ id: string }> }>(
  async (request, { params, token }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = magazineArticleEventsSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const body = parsed.data

    // افزایش در خود دیتابیس انجام می‌شود (نه read-modify-write) تا دو درخواست هم‌زمان گم نشوند
    const [row] = await withTenant(token.tid, (tx) =>
      tx
        .update(articles)
        .set({
          views: sql`${articles.views} + ${body.views ?? 0}`,
          ctaClicks: sql`${articles.ctaClicks} + ${body.cta_clicks ?? 0}`,
          readSecondsTotal: sql`${articles.readSecondsTotal} + ${body.read_seconds ?? 0}`,
          updatedAt: new Date(),
        })
        .where(eq(articles.id, id))
        .returning({
          views: articles.views,
          ctaClicks: articles.ctaClicks,
          readSecondsTotal: articles.readSecondsTotal,
        }),
    )
    if (!row) return jsonError(404, "مقاله پیدا نشد")

    return NextResponse.json(articleStats(row))
  },
  "magazine",
)
