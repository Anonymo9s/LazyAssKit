import { and, eq, inArray, sql } from "drizzle-orm"
import { NextResponse } from "next/server"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { smsAgentTokenId } from "@/lib/token-context"
import {
  closeStalePausedDispatchRuns,
  createDispatchRun,
  listQueuedCampaignIds,
  queueFingerprint,
  SUPERSEDED_STALE,
  SUPERSEDED_STALE_USER_MESSAGE,
} from "@/lib/sms-campaign-dispatch"
import {
  canDispatchSms,
  confirmationMatchesContext,
  deliverSmsDispatchRows,
  smsSendConfirmationSchema,
  verifySmsConfirmation,
  type PreparedSmsDispatchRow,
  type SmsDispatchScope,
} from "@/lib/sms-dispatch"
import { claimConfirmedSmsRows, heartbeatSmsClaim } from "@/lib/sms-dispatch-db"
import { allowSmsDryDelivery } from "@/lib/sms-dry-run"
import { lineRolesOf, smsConfigured, smsSegments } from "@/lib/sms"
import {
  approvalMatchesSmsConfirmation,
  consumeSmsSendApproval,
  verifySmsSendApproval,
} from "@/lib/sms-send-approval"

const outbox = schema.smsOutbox
const campaigns = schema.campaigns
const tenants = schema.tenants

function scopeSql(scope: SmsDispatchScope, campaignId: string | null) {
  return scope === "campaign"
    ? sql`kind = 'campaign' and campaign_id = ${campaignId}`
    : sql`kind <> 'campaign' and campaign_id is null`
}

export const POST = withAuth(async (request, { session }) => {
  // بدنه عمداً confirmationToken (+ مهر انسانی برای توکن) است. کلاینت قدیمی/خالی
  // پیش از لمس صف یا provider رد می‌شود.
  const body = smsSendConfirmationSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return jsonError(400, "توکن تأیید ارسال لازم است")

  const verified = verifySmsConfirmation(body.data.confirmationToken)
  if (!verified.ok) {
    return jsonError(
      verified.reason === "expired" ? 409 : 400,
      verified.reason === "expired"
        ? "پیش‌نمایش منقضی شده است؛ دوباره آن را آماده کنید"
        : "توکن تأیید ارسال نامعتبر است",
    )
  }

  const tokenId = session.uid ? null : smsAgentTokenId()
  const userId = session.uid ?? tokenId
  const payload = verified.payload
  if (
    !userId ||
    !confirmationMatchesContext(payload, {
      tenantId: session.tid,
      userId,
      actor: session.uid ? "user" : "token",
    }) ||
    !canDispatchSms(session, payload.scope, tokenId)
  ) {
    return jsonError(403, "این تأیید متعلق به کاربر یا دامنهٔ فعلی نیست")
  }

  // ارسال با توکن: مهرِ مدیر انسانی الزامی است (همان مدل `vishnu_write`).
  // نشست انسانی با پیش‌نمایش خودش مهر اضافه نمی‌خواهد.
  if (session.uid === null) {
    const approval = verifySmsSendApproval(body.data.confirmation)
    if (
      !approval.ok ||
      !approvalMatchesSmsConfirmation(approval.payload, {
        tid: session.tid,
        confirmationToken: body.data.confirmationToken,
      })
    ) {
      return jsonError(403, "ارسال با توکن نیازمند مهر مدیر انسانی است")
    }
    const fresh = await consumeSmsSendApproval(session.tid, approval.payload)
    if (!fresh) return jsonError(409, "این مهر قبلاً استفاده شده است")
  }

  // Phase 2: یک تأیید → ایجاد اجرای تدریجی (ارسال واقعی در /tick)
  if (payload.runAll) {
    if (payload.scope !== "campaign" || !payload.campaignId) {
      return jsonError(400, "ارسال کامل فقط برای کمپین است")
    }
    if (!smsConfigured() && !allowSmsDryDelivery()) {
      return jsonError(409, "سرویس پیامک پیکربندی نشده است؛ هیچ پیامی ارسال نشد")
    }
    try {
      // Commit stale close on its own — must not roll back if this campaign's start 409s.
      const closedStale = await withTenant(session.tid, async (tx) => {
        const closed = await closeStalePausedDispatchRuns(tx)
        for (const row of closed) {
          await logAudit(tx, session, {
            action: "update",
            entity: "sms_campaign_dispatch_run",
            entityId: row.id,
            diff: {
              status: "cancelled",
              reason: SUPERSEDED_STALE,
              campaignId: row.campaignId,
            },
          })
        }
        return closed
      })
      const closedThisCampaign = closedStale.some((c) => c.campaignId === payload.campaignId)

      const started = await withTenant(session.tid, async (tx) => {
        const ids = await listQueuedCampaignIds(tx, payload.campaignId!)
        if (ids.length === 0) {
          const alreadySuperseded =
            closedThisCampaign ||
            Boolean(
              (
                await tx
                  .select({ id: schema.smsCampaignDispatchRuns.id })
                  .from(schema.smsCampaignDispatchRuns)
                  .where(
                    and(
                      eq(schema.smsCampaignDispatchRuns.campaignId, payload.campaignId!),
                      eq(schema.smsCampaignDispatchRuns.status, "cancelled"),
                      eq(schema.smsCampaignDispatchRuns.lastError, SUPERSEDED_STALE),
                    ),
                  )
                  .limit(1)
              )[0],
            )
          throw new HttpError(
            409,
            alreadySuperseded ? SUPERSEDED_STALE_USER_MESSAGE : "پیامی در صف این کمپین نیست",
          )
        }
        const fingerprint = queueFingerprint(ids)
        if (
          fingerprint !== payload.queueFingerprint ||
          ids.length !== payload.queueCount
        ) {
          throw new HttpError(409, "صف کمپین پس از پیش‌نمایش تغییر کرده است؛ دوباره تأیید کنید")
        }
        const run = await createDispatchRun(tx, {
          tenantId: session.tid,
          campaignId: payload.campaignId!,
          queueFingerprint: fingerprint,
          total: ids.length,
          approvedBy: session.uid,
        })
        await logAudit(tx, session, {
          action: "create",
          entity: "sms_campaign_dispatch_run",
          entityId: run.id,
          diff: { campaignId: payload.campaignId, total: run.total, dryRun: run.dryRun },
        })
        return run
      })
      return NextResponse.json({
        dispatchRunId: started.id,
        sent: 0,
        failed: 0,
        remaining: started.remainingQueued,
        total: started.total,
        dryRun: started.dryRun,
        chunkSize: started.chunkSize,
        perMinute: started.perMinute,
      })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  }

  if (payload.ids.length === 0) return jsonError(409, "پیامی برای ارسال در این پیش‌نمایش نیست")

  if (!smsConfigured() && !allowSmsDryDelivery()) {
    return jsonError(409, "سرویس پیامک پیکربندی نشده است؛ هیچ پیامی ارسال نشد")
  }

  let claim: { rows: PreparedSmsDispatchRow[]; fence: string }
  try {
    claim = await claimConfirmedSmsRows(session.tid, payload)
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }

  let currentFence = claim.fence
  let result: { sent: number; failed: number; deferred: number }
  let deferredReason: string | null = null
  try {
    result = await deliverSmsDispatchRows(
      claim.rows,
      {
        beforeProviderRequest: async (remaining) => {
          currentFence = await heartbeatSmsClaim(session.tid, remaining, currentFence)
          return currentFence
        },
        // پذیرش provider و رویداد پیگیری یک تراکنش‌اند. اگر درج رویداد rollback
        // شود، ردیف sent هم rollback می‌شود و در sending می‌ماند (و دوباره‌فرستی
        // خودکار ندارد)؛ «شاید ارسال‌شده» هرگز به queued برنمی‌گردد.
        onAccepted: async (accepted, providerIds, fence, texts) => {
          if (!fence) throw new HttpError(409, "نشان مالکیت ارسال در دسترس نیست")
          await withTenant(session.tid, async (tx) => {
            for (const [index, row] of accepted.entries()) {
              const [updated] = await tx
                .update(outbox)
                .set({
                  status: "sent",
                  body: texts[index] ?? row.body,
                  providerMessageId: providerIds[index] ?? null,
                  error: null,
                  sentAt: new Date(),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(outbox.id, row.id),
                    eq(outbox.status, "sending"),
                    eq(outbox.updatedAt, new Date(fence)),
                  ),
                )
                .returning({ id: outbox.id, recallId: outbox.recallId })
              if (!updated) {
                throw new HttpError(409, "مالکیت پیام پذیرفته‌شده تغییر کرده است؛ نتیجه نامطمئن ماند")
              }

              if (updated.recallId) {
                const [event] = await tx
                  .insert(schema.recallEvents)
                  .values({
                    tenantId: session.tid,
                    recallId: updated.recallId,
                    kind: "sms",
                    // `created_by` به `users` اشاره دارد؛ کارِ توکن را `audit` می‌گوید
                    createdBy: session.uid,
                  })
                  .returning({ id: schema.recallEvents.id })
                await logAudit(tx, session, {
                  action: "create",
                  entity: "recall_event",
                  entityId: event.id,
                  diff: { recallId: updated.recallId, kind: "sms", source: "sms_outbox" },
                })
              }
            }
          })
        },
        onRejected: async (rejected, error, fence) => {
          if (!fence) throw new HttpError(409, "نشان مالکیت ارسال در دسترس نیست")
          await withTenant(session.tid, async (tx) => {
            const ids = rejected.map((row) => row.id)
            const updated = await tx
              .update(outbox)
              .set({ status: "failed", error, updatedAt: new Date() })
              .where(
                and(
                  inArray(outbox.id, ids),
                  eq(outbox.status, "sending"),
                  eq(outbox.updatedAt, new Date(fence)),
                ),
              )
              .returning({ id: outbox.id })
            if (updated.length !== ids.length) {
              throw new HttpError(409, "مالکیت ردیف ردشده تغییر کرده است؛ وضعیت دست‌نخورده ماند")
            }
          })
        },
        onDeferred: async (held, error, fence) => {
          if (!fence) throw new HttpError(409, "نشان مالکیت ارسال در دسترس نیست")
          deferredReason = error
          await withTenant(session.tid, async (tx) => {
            const ids = held.map((row) => row.id)
            const updated = await tx
              .update(outbox)
              .set({ status: "queued", error, updatedAt: new Date() })
              .where(
                and(
                  inArray(outbox.id, ids),
                  eq(outbox.status, "sending"),
                  eq(outbox.updatedAt, new Date(fence)),
                ),
              )
              .returning({ id: outbox.id })
            if (updated.length !== ids.length) {
              throw new HttpError(409, "مالکیت ردیف نگه داشته‌شده تغییر کرده است؛ وضعیت دست‌نخورده ماند")
            }
          })
        },
      },
    )
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }

  const remaining = await withTenant(session.tid, async (tx) => {
    const status = payload.mode === "queued" ? "queued" : "failed"
    const scope = scopeSql(payload.scope, payload.campaignId)
    const count = await tx.execute<{ count: string }>(sql`
      select count(*)::text as count
      from sms_outbox
      where tenant_id = current_setting('app.tenant_id')::uuid
        and ${scope}
        and status = ${status}
    `)
    await logAudit(tx, session, {
      action: "update",
      entity: "sms_outbox",
      diff: {
        action: "send-confirmed",
        scope: payload.scope,
        campaignId: payload.campaignId,
        mode: payload.mode,
        sent: result.sent,
        failed: result.failed,
        deferred: result.deferred,
      },
    })

    // هزینهٔ کمپین = جمع هزینهٔ پیامک‌های واقعاً ارسال‌شدهٔ همان کمپین
    // (CAC/ROI بدون ورود دستی هزینه در ساخت کمپین)
    if (payload.scope === "campaign" && payload.campaignId && result.sent > 0) {
      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      const { partPrice } = lineRolesOf(tenant?.config)
      const sentRows = await tx
        .select({ body: outbox.body, lineNumber: outbox.lineNumber })
        .from(outbox)
        .where(and(eq(outbox.campaignId, payload.campaignId), eq(outbox.status, "sent")))
      let smsCost = 0
      let priced = false
      for (const row of sentRows) {
        const price = partPrice[row.lineNumber ?? ""]
        if (price === undefined) continue
        priced = true
        smsCost += smsSegments(row.body) * price
      }
      if (priced) {
        await tx
          .update(campaigns)
          .set({ cost: smsCost, updatedAt: new Date() })
          .where(eq(campaigns.id, payload.campaignId))
      }
    }

    return Number(count.rows[0]?.count ?? 0)
  })

  return NextResponse.json({
    sent: result.sent,
    failed: result.failed,
    deferred: result.deferred,
    remaining,
    ...(deferredReason ? { reason: deferredReason } : {}),
  })
}, ["management", "secretary", "sales"])
