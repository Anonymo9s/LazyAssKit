// صف تحلیل کمپین برای Vishnu Keeper — enqueue از UI، claim/complete از MCP.
// ارسال پیامک نیست؛ فقط متن تحلیل با حسابرسی.
import { and, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm"

import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import type { SessionPayload } from "@/lib/session"
import { smsAgentTokenId } from "@/lib/token-context"

export const SMS_ANALYSIS_CLAIM_TTL_MS = 15 * 60 * 1000
export const SMS_ANALYSIS_PROMPT_MAX = 8_000
export const SMS_ANALYSIS_TEXT_MAX = 20_000

const jobs = schema.smsAnalysisJobs
const campaigns = schema.campaigns

export type SmsAnalysisJobRow = typeof jobs.$inferSelect

/** کارهای claimشدهٔ منقضی را به pending برمی‌گرداند (داخل همان تراکنش). */
export async function reclaimExpiredSmsAnalysisClaims(tx: Tx, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - SMS_ANALYSIS_CLAIM_TTL_MS)
  const rows = await tx
    .update(jobs)
    .set({
      status: "pending",
      claimedAt: null,
      claimedByTokenId: null,
      updatedAt: now,
    })
    .where(and(eq(jobs.status, "claimed"), isNotNull(jobs.claimedAt), lt(jobs.claimedAt, cutoff)))
    .returning({ id: jobs.id })
  return rows.length
}

/**
 * ساخت یا بازگرداندن کارِ باز برای کمپین (idempotent).
 * کلیک تکراری دکمه کار تازه نمی‌سازد.
 */
export async function enqueueSmsAnalysisJob(
  tx: Tx,
  session: SessionPayload,
  input: { campaignId: string; prompt: string },
): Promise<{ job: SmsAnalysisJobRow; created: boolean }> {
  await reclaimExpiredSmsAnalysisClaims(tx)

  const prompt = input.prompt.trim()
  if (!prompt) throw new HttpError(400, "متن پیش‌نویس تحلیل خالی است")
  if (prompt.length > SMS_ANALYSIS_PROMPT_MAX) throw new HttpError(400, "پیش‌نویس تحلیل خیلی بلند است")

  const [campaign] = await tx.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, input.campaignId)).limit(1)
  if (!campaign) throw new HttpError(404, "کمپین پیدا نشد")

  const [open] = await tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.campaignId, input.campaignId), inArray(jobs.status, ["pending", "claimed"])))
    .limit(1)
  if (open) return { job: open, created: false }

  try {
    const [created] = await tx
      .insert(jobs)
      .values({
        tenantId: session.tid,
        campaignId: input.campaignId,
        status: "pending",
        prompt,
        createdByUid: session.uid,
      })
      .returning()
    await logAudit(tx, session, {
      action: "enqueue",
      entity: "sms_analysis_job",
      entityId: created.id,
      diff: { campaignId: input.campaignId },
    })
    return { job: created, created: true }
  } catch (error) {
    // مسابقهٔ دو کلیک همزمان — ایندکس یکتای open را به کارِ موجود تبدیل می‌کند
    const [again] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.campaignId, input.campaignId), inArray(jobs.status, ["pending", "claimed"])))
      .limit(1)
    if (again) return { job: again, created: false }
    throw error
  }
}

export async function listOpenSmsAnalysisJobs(tx: Tx): Promise<SmsAnalysisJobRow[]> {
  await reclaimExpiredSmsAnalysisClaims(tx)
  return tx
    .select()
    .from(jobs)
    .where(inArray(jobs.status, ["pending", "claimed"]))
    .orderBy(desc(jobs.createdAt))
    .limit(100)
}

export async function latestSmsAnalysisForCampaign(
  tx: Tx,
  campaignId: string,
): Promise<{ open: SmsAnalysisJobRow | null; lastCompleted: SmsAnalysisJobRow | null; campaignAnalysis: string | null; campaignAnalyzedAt: Date | null }> {
  await reclaimExpiredSmsAnalysisClaims(tx)
  const [campaign] = await tx
    .select({
      keeperAnalysis: campaigns.keeperAnalysis,
      keeperAnalyzedAt: campaigns.keeperAnalyzedAt,
    })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1)
  if (!campaign) throw new HttpError(404, "کمپین پیدا نشد")

  const [open] = await tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.campaignId, campaignId), inArray(jobs.status, ["pending", "claimed"])))
    .limit(1)
  const [lastCompleted] = await tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.campaignId, campaignId), eq(jobs.status, "completed")))
    .orderBy(desc(jobs.completedAt))
    .limit(1)

  return {
    open: open ?? null,
    lastCompleted: lastCompleted ?? null,
    campaignAnalysis: campaign.keeperAnalysis,
    campaignAnalyzedAt: campaign.keeperAnalyzedAt,
  }
}

/** فقط توکن Vishnu Keeper (و نام‌های قدیمی allowlist). */
export async function claimSmsAnalysisJob(tx: Tx, session: SessionPayload, jobId: string): Promise<SmsAnalysisJobRow> {
  const tokenId = smsAgentTokenId()
  if (!tokenId) throw new HttpError(403, "تحلیل کمپین فقط با توکن Vishnu Keeper")

  await reclaimExpiredSmsAnalysisClaims(tx)

  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).limit(1)
  if (!job) throw new HttpError(404, "کار تحلیل پیدا نشد")
  if (job.status === "completed" || job.status === "failed") {
    throw new HttpError(409, "این کار تحلیل دیگر باز نیست")
  }
  if (job.status === "claimed" && job.claimedByTokenId && job.claimedByTokenId !== tokenId) {
    throw new HttpError(409, "کار تحلیل را توکن دیگری گرفته است")
  }

  const now = new Date()
  const [updated] = await tx
    .update(jobs)
    .set({
      status: "claimed",
      claimedAt: now,
      claimedByTokenId: tokenId,
      updatedAt: now,
    })
    .where(and(eq(jobs.id, jobId), inArray(jobs.status, ["pending", "claimed"])))
    .returning()
  if (!updated) throw new HttpError(409, "کار تحلیل قابل گرفتن نبود")

  await logAudit(tx, session, {
    action: "claim",
    entity: "sms_analysis_job",
    entityId: jobId,
    diff: { campaignId: updated.campaignId },
  })
  return updated
}

export async function completeSmsAnalysisJob(
  tx: Tx,
  session: SessionPayload,
  jobId: string,
  analysisTextRaw: string,
): Promise<SmsAnalysisJobRow> {
  const tokenId = smsAgentTokenId()
  if (!tokenId) throw new HttpError(403, "تحلیل کمپین فقط با توکن Vishnu Keeper")

  const analysisText = analysisTextRaw.trim()
  if (!analysisText) throw new HttpError(400, "متن تحلیل خالی است")
  if (analysisText.length > SMS_ANALYSIS_TEXT_MAX) throw new HttpError(400, "متن تحلیل خیلی بلند است")

  await reclaimExpiredSmsAnalysisClaims(tx)

  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).limit(1)
  if (!job) throw new HttpError(404, "کار تحلیل پیدا نشد")
  if (job.status !== "claimed") throw new HttpError(409, "اول باید کار تحلیل را بگیرید")
  if (job.claimedByTokenId !== tokenId) throw new HttpError(403, "این کار تحلیل مال توکن دیگری است")

  const now = new Date()
  const [updated] = await tx
    .update(jobs)
    .set({
      status: "completed",
      analysisText,
      completedAt: now,
      updatedAt: now,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, "claimed"), eq(jobs.claimedByTokenId, tokenId)))
    .returning()
  if (!updated) throw new HttpError(409, "تکمیل کار تحلیل انجام نشد")

  await tx
    .update(campaigns)
    .set({ keeperAnalysis: analysisText, keeperAnalyzedAt: now, updatedAt: now })
    .where(eq(campaigns.id, updated.campaignId))

  await logAudit(tx, session, {
    action: "complete",
    entity: "sms_analysis_job",
    entityId: jobId,
    diff: { campaignId: updated.campaignId, chars: analysisText.length },
  })
  return updated
}

/** برای تست واحد بدون پایگاه — منطق TTL */
export function isClaimExpired(claimedAt: Date | null | undefined, now = new Date()): boolean {
  if (!claimedAt) return false
  return now.getTime() - claimedAt.getTime() >= SMS_ANALYSIS_CLAIM_TTL_MS
}

/** شمار باز برای هاب؛ بدون نیاز به join پیچیده */
export async function countOpenSmsAnalysisJobs(tx: Tx): Promise<number> {
  await reclaimExpiredSmsAnalysisClaims(tx)
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(inArray(jobs.status, ["pending", "claimed"]))
  return Number(row?.n ?? 0)
}
