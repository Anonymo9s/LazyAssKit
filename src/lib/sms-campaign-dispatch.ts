/**
 * ارسال تدریجی کمپین پس از یک تأیید انسانی (Phase 2).
 * آهنگ (chunk / per-minute) سقف محصولی نیست — فقط pacing.
 * تحویل provider بیرون از تراکنش claim انجام می‌شود.
 */
import { createHash } from "node:crypto"
import { and, eq, inArray, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { schema } from "@/db"
import { tehranIsoDate } from "@/lib/date"
import {
  deliverSmsDispatchRows,
  type PreparedSmsDispatchRow,
  type SmsDispatchStoredRow,
} from "./sms-dispatch"
import { allowSmsDryDelivery, smsDeliveryDryRun } from "./sms-dry-run"
import {
  encodeQuietPause,
  lineRolesOf,
  nextQuietHoursResumeHhmm,
  parseQuietPause,
  QUIET_PAUSE_PREFIX,
  quietHoursReason,
  smsConfigured,
  smsSegments,
} from "./sms"
import { evaluateSmsPolicy } from "./sms-policy"

const runs = schema.smsCampaignDispatchRuns
const outbox = schema.smsOutbox

/** Machine reason when a quiet-paused run from an earlier Tehran day is closed. */
export const SUPERSEDED_STALE = "superseded_stale" as const
/** Persian history label for superseded_stale runs (no schema change). */
export const SUPERSEDED_STALE_LABEL = "بسته‌شده — منقضی" as const
/** Staff-facing truth when overnight quiet-pause leftovers were closed (not «queue empty»). */
export const SUPERSEDED_STALE_USER_MESSAGE =
  "اجرای قبلی به‌خاطر منقضی‌شدن بسته شد؛ پیام‌های مانده لغو شدند و ارسال نمی‌شوند." as const

export function defaultDispatchChunkSize(): number {
  const n = Number(process.env.SMS_CAMPAIGN_DISPATCH_CHUNK)
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.trunc(n), 500) : 100
}

export function defaultDispatchPerMinute(): number {
  const n = Number(process.env.SMS_CAMPAIGN_DISPATCH_PER_MINUTE)
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.trunc(n), 5000) : 300
}

export function queueFingerprint(ids: string[]): string {
  return createHash("sha256").update(ids.join("\n")).digest("hex")
}

export async function listQueuedCampaignIds(tx: Tx, campaignId: string): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select id::text as id
    from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign'
      and campaign_id = ${campaignId}
      and status = 'queued'
    order by created_at, id
  `)
  return rows.rows.map((r) => r.id)
}

export async function estimateQueuedCampaignCost(
  tx: Tx,
  campaignId: string,
  tenantConfig: unknown,
): Promise<{ count: number; parts: number; estimatedRials: number | null; unknownPriceCount: number }> {
  const roles = lineRolesOf(tenantConfig)
  const groups = await tx.execute<{ body: string; lineNumber: string | null; n: string }>(sql`
    select body, line_number as "lineNumber", count(*)::text as n
    from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign'
      and campaign_id = ${campaignId}
      and status = 'queued'
    group by body, line_number
  `)
  let count = 0
  let parts = 0
  let estimatedRials = 0
  let unknownPriceCount = 0
  for (const g of groups.rows) {
    const n = Number(g.n)
    const sender = g.lineNumber || process.env.SMS_SENDER || ""
    const body = g.body
    const seg = smsSegments(body)
    count += n
    parts += seg * n
    const price = roles.partPrice[sender]
    if (price === undefined) unknownPriceCount += seg * n
    else estimatedRials += price * seg * n
  }
  return {
    count,
    parts,
    estimatedRials: unknownPriceCount > 0 ? null : estimatedRials,
    unknownPriceCount,
  }
}

export type DispatchRunPublic = {
  id: string
  campaignId: string
  status: string
  total: number
  sent: number
  failed: number
  chunkSize: number
  perMinute: number
  dryRun: boolean
  lastError: string | null
  remainingQueued: number
  resumeAt?: string | null
}

function toPublic(
  run: typeof runs.$inferSelect,
  remainingQueued: number,
): DispatchRunPublic {
  if (run.lastError === SUPERSEDED_STALE) {
    return {
      id: run.id,
      campaignId: run.campaignId,
      status: run.status,
      total: run.total,
      sent: run.sent,
      failed: run.failed,
      chunkSize: run.chunkSize,
      perMinute: run.perMinute,
      dryRun: run.dryRun,
      lastError: SUPERSEDED_STALE_LABEL,
      remainingQueued,
      resumeAt: null,
    }
  }
  const pause = parseQuietPause(run.lastError)
  return {
    id: run.id,
    campaignId: run.campaignId,
    // Public "paused" without a DB enum migration — stored as pending + lastError marker.
    status: pause ? "paused" : run.status,
    total: run.total,
    sent: run.sent,
    failed: run.failed,
    chunkSize: run.chunkSize,
    perMinute: run.perMinute,
    dryRun: run.dryRun,
    lastError: pause ? pause.reason : run.lastError,
    remainingQueued,
    resumeAt: pause?.resumeAt ?? null,
  }
}

/**
 * Close quiet-paused runs from an earlier Tehran calendar day.
 * Idempotent: only transitions pending/running + PAUSE_QUIET → cancelled + superseded_stale.
 * Outbox has no `canceled` enum — queued/sending rows become failed + superseded_stale (kept).
 */
export async function closeStalePausedDispatchRuns(
  tx: Tx,
  options: { now?: Date } = {},
): Promise<{ id: string; campaignId: string }[]> {
  const now = options.now ?? new Date()
  const today = tehranIsoDate(now)
  const locked = await tx.execute<{ id: string; campaign_id: string; updated_at: Date }>(sql`
    select id::text as id, campaign_id::text as campaign_id, updated_at
    from sms_campaign_dispatch_runs
    where tenant_id = current_setting('app.tenant_id')::uuid
      and status in ('pending', 'running')
      and last_error like ${`${QUIET_PAUSE_PREFIX}%`}
    for update
  `)
  const closed: { id: string; campaignId: string }[] = []
  for (const row of locked.rows) {
    if (tehranIsoDate(row.updated_at) >= today) continue
    const [updated] = await tx
      .update(runs)
      .set({
        status: "cancelled",
        lastError: SUPERSEDED_STALE,
        updatedAt: now,
      })
      .where(
        and(
          eq(runs.id, row.id),
          inArray(runs.status, ["pending", "running"]),
          sql`${runs.lastError} like ${`${QUIET_PAUSE_PREFIX}%`}`,
        ),
      )
      .returning({ id: runs.id, campaignId: runs.campaignId })
    if (!updated) continue
    await tx
      .update(outbox)
      .set({
        status: "failed",
        error: SUPERSEDED_STALE,
        updatedAt: now,
      })
      .where(
        and(
          eq(outbox.campaignId, updated.campaignId),
          inArray(outbox.status, ["queued", "sending"]),
        ),
      )
    closed.push(updated)
  }
  return closed
}

/** Non-terminal runs (pending / running / paused). Cancelled superseded runs are excluded. */
export async function listActiveDispatchRuns(tx: Tx): Promise<DispatchRunPublic[]> {
  const rows = await tx
    .select()
    .from(runs)
    .where(inArray(runs.status, ["pending", "running"]))
    .orderBy(runs.createdAt)
  const out: DispatchRunPublic[] = []
  for (const run of rows) {
    const remainingQ = await tx.execute<{ n: string }>(sql`
      select count(*)::text as n from sms_outbox
      where tenant_id = current_setting('app.tenant_id')::uuid
        and kind = 'campaign' and campaign_id = ${run.campaignId} and status = 'queued'
    `)
    out.push(toPublic(run, Number(remainingQ.rows[0]?.n ?? 0)))
  }
  return out
}

export async function createDispatchRun(
  tx: Tx,
  input: {
    tenantId: string
    campaignId: string
    queueFingerprint: string
    total: number
    approvedBy: string | null
    chunkSize?: number
    perMinute?: number
  },
): Promise<DispatchRunPublic> {
  const dryRun = allowSmsDryDelivery() || smsDeliveryDryRun()
  if (!dryRun && !smsConfigured()) {
    throw new Error("سرویس پیامک پیکربندی نشده است")
  }
  const [row] = await tx
    .insert(runs)
    .values({
      tenantId: input.tenantId,
      campaignId: input.campaignId,
      queueFingerprint: input.queueFingerprint,
      total: input.total,
      chunkSize: input.chunkSize ?? defaultDispatchChunkSize(),
      perMinute: input.perMinute ?? defaultDispatchPerMinute(),
      dryRun,
      approvedBy: input.approvedBy,
      status: "pending",
    })
    .returning()
  return toPublic(row, input.total)
}

export function computePaceBudget(input: {
  perMinute: number
  sentInWindow: number
  windowStartedAt: Date | null
  now: Date
}): { allowed: number; waitMs: number; windowStartedAt: Date; sentInWindow: number } {
  const windowMs = 60_000
  let windowStartedAt = input.windowStartedAt
  let sentInWindow = input.sentInWindow
  if (!windowStartedAt || input.now.getTime() - windowStartedAt.getTime() >= windowMs) {
    windowStartedAt = input.now
    sentInWindow = 0
  }
  const allowed = Math.max(0, input.perMinute - sentInWindow)
  if (allowed <= 0) {
    return {
      allowed: 0,
      waitMs: Math.max(0, windowMs - (input.now.getTime() - windowStartedAt.getTime())),
      windowStartedAt,
      sentInWindow,
    }
  }
  return { allowed, waitMs: 0, windowStartedAt, sentInWindow }
}

export type ClaimedChunk = {
  rows: PreparedSmsDispatchRow[]
  fence: Date
  windowStartedAt: Date
  sentInWindow: number
  dryRun: boolean
  waitMs: number
}

export type ClaimDispatchResult =
  | { kind: "wait"; waitMs: number; run: DispatchRunPublic; closedStale: { id: string; campaignId: string }[] }
  | { kind: "done"; run: DispatchRunPublic; closedStale: { id: string; campaignId: string }[] }
  | {
      kind: "paused"
      run: DispatchRunPublic
      reason: string
      resumeAt: string
      closedStale: { id: string; campaignId: string }[]
    }
  | {
      kind: "chunk"
      run: DispatchRunPublic
      chunk: ClaimedChunk
      closedStale: { id: string; campaignId: string }[]
    }

/** ادعا داخل تراکنش؛ wait / done / paused / chunk */
export async function claimDispatchChunk(
  tx: Tx,
  runId: string,
  options: { now?: Date } = {},
): Promise<ClaimDispatchResult> {
  const now = options.now ?? new Date()
  // Overnight quiet-paused runs must never resume — close before any claim/send.
  const closedStale = await closeStalePausedDispatchRuns(tx, { now })

  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1)
  if (!run) throw new Error("اجرای ارسال پیدا نشد")

  const remainingQ = await tx.execute<{ n: string }>(sql`
    select count(*)::text as n from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign' and campaign_id = ${run.campaignId} and status = 'queued'
  `)
  const remainingQueued = Number(remainingQ.rows[0]?.n ?? 0)

  if (run.status === "completed" || run.status === "cancelled" || run.status === "failed") {
    return { kind: "done", run: toPublic(run, remainingQueued), closedStale }
  }

  const existingPause = parseQuietPause(run.lastError)
  if (existingPause && remainingQueued > 0) {
    // Same Tehran day only — earlier-day pauses were closed above.
    const stillQuiet = !evaluateSmsPolicy({
      now,
      category: "marketing",
      text: "x",
    }).ok
    if (stillQuiet) {
      return {
        kind: "paused",
        run: toPublic(run, remainingQueued),
        reason: existingPause.reason,
        resumeAt: existingPause.resumeAt,
        closedStale,
      }
    }
    await tx
      .update(runs)
      .set({ lastError: null, status: "pending", updatedAt: now })
      .where(eq(runs.id, runId))
  }

  const budget = computePaceBudget({
    perMinute: run.perMinute,
    sentInWindow: run.sentInWindow,
    windowStartedAt: run.windowStartedAt,
    now,
  })
  if (budget.allowed <= 0) {
    return { kind: "wait", waitMs: budget.waitMs, run: toPublic(run, remainingQueued), closedStale }
  }

  const take = Math.min(run.chunkSize, budget.allowed)
  const locked = await tx.execute<SmsDispatchStoredRow>(sql`
    select id, kind, to_phone as "toPhone", body,
           recall_id as "recallId", campaign_id as "campaignId",
           line_number as "lineNumber", status, updated_at as "updatedAt"
    from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign'
      and campaign_id = ${run.campaignId}
      and status = 'queued'
    order by created_at, id
    limit ${take}
    for update skip locked
  `)

  if (locked.rows.length === 0) {
    const [done] = await tx
      .update(runs)
      .set({ status: "completed", updatedAt: now })
      .where(eq(runs.id, runId))
      .returning()
    return { kind: "done", run: toPublic(done, 0), closedStale }
  }

  const fence = new Date()
  const ids = locked.rows.map((r) => r.id)
  await tx
    .update(outbox)
    .set({ status: "sending", error: null, updatedAt: fence })
    .where(and(inArray(outbox.id, ids), eq(outbox.status, "queued")))

  await tx
    .update(runs)
    .set({ status: "running", windowStartedAt: budget.windowStartedAt, updatedAt: now })
    .where(eq(runs.id, runId))

  const [fresh] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1)
  const prepared: PreparedSmsDispatchRow[] = locked.rows.map((row) => ({
    ...row,
    sender: row.lineNumber || process.env.SMS_SENDER || "",
    parts: smsSegments(row.body),
    status: "sending" as const,
    updatedAt: fence,
  }))

  return {
    kind: "chunk",
    run: toPublic(fresh, Math.max(0, remainingQueued - prepared.length)),
    chunk: {
      rows: prepared,
      fence,
      windowStartedAt: budget.windowStartedAt,
      sentInWindow: budget.sentInWindow,
      dryRun: run.dryRun,
      waitMs: 0,
    },
    closedStale,
  }
}

export async function finalizeDispatchChunk(
  tx: Tx,
  runId: string,
  input: {
    sent: number
    failed: number
    windowStartedAt: Date
    priorSentInWindow: number
  },
): Promise<DispatchRunPublic> {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1)
  if (!run) throw new Error("اجرای ارسال پیدا نشد")

  const [updated] = await tx
    .update(runs)
    .set({
      sent: run.sent + input.sent,
      failed: run.failed + input.failed,
      sentInWindow: input.priorSentInWindow + input.sent + input.failed,
      windowStartedAt: input.windowStartedAt,
      updatedAt: new Date(),
    })
    .where(eq(runs.id, runId))
    .returning()

  const remainingQ = await tx.execute<{ n: string }>(sql`
    select count(*)::text as n from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign' and campaign_id = ${run.campaignId} and status = 'queued'
  `)
  const remainingQueued = Number(remainingQ.rows[0]?.n ?? 0)
  if (remainingQueued === 0) {
    const [done] = await tx
      .update(runs)
      .set({ status: "completed", lastError: null, updatedAt: new Date() })
      .where(eq(runs.id, runId))
      .returning()
    return toPublic(done, 0)
  }
  return toPublic(updated, remainingQueued)
}

/** Pause a run when the whole claimed chunk is held by quiet hours (no migration). */
export async function pauseDispatchForQuietHours(
  tx: Tx,
  runId: string,
  input: {
    reason: string
    now?: Date
  },
): Promise<DispatchRunPublic & { resumeAt: string; reason: string }> {
  const now = input.now ?? new Date()
  const resumeAt = nextQuietHoursResumeHhmm("marketing", now)
  const reason = input.reason || quietHoursReason("marketing")
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1)
  if (!run) throw new Error("اجرای ارسال پیدا نشد")
  const [updated] = await tx
    .update(runs)
    .set({
      status: "pending",
      lastError: encodeQuietPause(resumeAt, reason),
      updatedAt: now,
    })
    .where(eq(runs.id, runId))
    .returning()
  const remainingQ = await tx.execute<{ n: string }>(sql`
    select count(*)::text as n from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign' and campaign_id = ${updated.campaignId} and status = 'queued'
  `)
  const publicRun = toPublic(updated, Number(remainingQ.rows[0]?.n ?? 0))
  return { ...publicRun, resumeAt, reason }
}

export async function deliverCampaignChunk(
  rows: PreparedSmsDispatchRow[],
  dryRun: boolean,
  onAccepted: (
    rows: PreparedSmsDispatchRow[],
    ids: (string | null)[],
    texts: string[],
  ) => Promise<void>,
  onRejected: (rows: PreparedSmsDispatchRow[], error: string, fence?: string) => Promise<void>,
  onDeferred: (
    rows: PreparedSmsDispatchRow[],
    error: string,
    fence?: string,
  ) => Promise<void> = async () => undefined,
  options: { now?: Date; fence?: string } = {},
): Promise<{ sent: number; failed: number; deferred: number; lastDeferredReason: string | null }> {
  if (dryRun || allowSmsDryDelivery()) {
    await onAccepted(
      rows,
      rows.map(() => "dry-run"),
      rows.map((row) => row.body),
    )
    return { sent: rows.length, failed: 0, deferred: 0, lastDeferredReason: null }
  }
  const claimFence = options.fence
  return deliverSmsDispatchRows(
    rows,
    {
      beforeProviderRequest: claimFence ? async () => claimFence : undefined,
      onAccepted: async (accepted, providerIds, _fence, texts) =>
        onAccepted(accepted, providerIds, texts),
      onRejected: async (rejected, error, fence) => onRejected(rejected, error, fence),
      onDeferred: async (held, error, fence) => onDeferred(held, error, fence),
    },
    { now: options.now },
  )
}

export async function getDispatchRun(tx: Tx, runId: string): Promise<DispatchRunPublic | null> {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1)
  if (!run) return null
  const remainingQ = await tx.execute<{ n: string }>(sql`
    select count(*)::text as n from sms_outbox
    where tenant_id = current_setting('app.tenant_id')::uuid
      and kind = 'campaign' and campaign_id = ${run.campaignId} and status = 'queued'
  `)
  return toPublic(run, Number(remainingQ.rows[0]?.n ?? 0))
}
