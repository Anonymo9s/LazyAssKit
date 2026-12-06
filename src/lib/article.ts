// منطق خالص مقاله‌های مجله (CONTRACTS §3، scope=magazine) — تست‌پذیر، جدا از route.

export type ArticleStatus = "draft" | "scheduled" | "published"

/**
 * وضعیت مؤثر مقاله.
 * تصمیم مالک (2026-08-08): گذار `scheduled → published` هنگام **خواندن** محاسبه می‌شود،
 * نه با `cron`؛ پس هیچ کار پس‌زمینه‌ای نیست که جا بماند و وضعیت ذخیره‌شده دست‌نخورده می‌ماند.
 */
export function effectiveArticleStatus(
  status: ArticleStatus,
  publishAt: Date | string | null,
  now: Date = new Date(),
): ArticleStatus {
  if (status !== "scheduled" || !publishAt) return status
  const at = typeof publishAt === "string" ? new Date(publishAt) : publishAt
  if (Number.isNaN(at.getTime())) return status
  return at.getTime() <= now.getTime() ? "published" : status
}

/**
 * نشانی عمومی مقاله. پایه از `tenants.config.magazine_base_url` می‌آید و اگر نبود از
 * متغیر محیطی `MAGAZINE_BASE_URL` (تصمیم مالک 2026-08-08). مسیرِ زیرِ دامنه هم داخل
 * همین پایه می‌آید (`https://site.ir/magazine`)، پس هسته چیزی دربارهٔ ساختار سایت فرض نمی‌کند.
 * بدون پایه، نشانی نسبی برمی‌گردد — بهتر از دامنهٔ حدسی.
 */
export function magazineUrl(
  config: unknown,
  slug: string,
  envBase: string | undefined = process.env.MAGAZINE_BASE_URL,
): string {
  const fromConfig =
    config && typeof config === "object"
      ? (config as Record<string, unknown>).magazine_base_url
      : undefined
  const base = typeof fromConfig === "string" && fromConfig.trim() ? fromConfig : (envBase ?? "")
  return `${base.trim().replace(/\/+$/, "")}/${slug}`
}

/** میانگین زمان مطالعه = مجموع ثانیه‌ها تقسیم بر بازدید؛ بدون بازدید یعنی `null` نه صفرِ گمراه‌کننده */
export function avgReadSeconds(readSecondsTotal: number, views: number): number | null {
  return views > 0 ? Math.round(readSecondsTotal / views) : null
}

/** پاسخ مشترک `stats` و `events` — یک شکل، یک جا (CONTRACTS §3) */
export function articleStats(row: { views: number; ctaClicks: number; readSecondsTotal: number }) {
  return {
    views: row.views,
    cta_clicks: row.ctaClicks,
    avg_read_seconds: avgReadSeconds(row.readSecondsTotal, row.views),
  }
}
