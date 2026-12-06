// یک تیک paced از اجرای ارسال تدریجی کمپین (Phase 2).
import { and, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  claimDispatchChunk,
  deliverCampaignChunk,
  finalizeDispatchChunk,
  pauseDispatchForQuietHours,
  SUPERSEDED_STALE,
} from "@/lib/sms-campaign-dispatch"
import { MARKETING_ROLES } from "@/lib/marketing"

const outbox = schema.smsOutbox

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (_request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const claimed = await withTenant(session.tid, async (tx) => {
        const result = await claimDispatchChunk(tx, id)
        for (const closed of result.closedStale) {
          await logAudit(tx, session, {
            action: "update",
            entity: "sms_campaign_dispatch_run",
            entityId: closed.id,
            diff: {
              status: "cancelled",
              reason: SUPERSEDED_STALE,
              campaignId: closed.campaignId,
            },
          })
        }
        return result
      })
      if (claimed.kind === "wait") {
        return NextResponse.json({
          waitMs: claimed.waitMs,
          sent: 0,
          failed: 0,
          deferred: 0,
          done: false,
          paused: false,
          run: claimed.run,
        })
      }
      if (claimed.kind === "done") {
        return NextResponse.json({
          waitMs: 0,
          sent: 0,
          failed: 0,
          deferred: 0,
          done: true,
          paused: false,
          supersededStale: claimed.closedStale.some((c) => c.id === id),
          run: claimed.run,
        })
      }
      if (claimed.kind === "paused") {
        return NextResponse.json({
          waitMs: 0,
          sent: 0,
          failed: 0,
          deferred: 0,
          done: false,
          paused: true,
          reason: claimed.reason,
          resumeAt: claimed.resumeAt,
          run: claimed.run,
        })
      }

      const { chunk } = claimed

      const claimFence = new Date(chunk.fence).toISOString()
      const result = await deliverCampaignChunk(
        chunk.rows,
        chunk.dryRun,
        async (accepted, providerIds, texts) => {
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
                    eq(outbox.updatedAt, new Date(claimFence)),
                  ),
                )
                .returning({ id: outbox.id })
              if (!updated) throw new HttpError(409, "مالکیت پیام پذیرفته‌شده تغییر کرده است")
            }
          })
        },
        async (rejected, error, fence) => {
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
              throw new HttpError(409, "مالکیت ردیف ردشده تغییر کرده است")
            }
          })
        },
        async (held, error, fence) => {
          if (!fence) throw new HttpError(409, "نشان مالکیت ارسال در دسترس نیست")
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
              throw new HttpError(409, "مالکیت ردیف نگه داشته‌شده تغییر کرده است")
            }
          })
        },
        { fence: claimFence },
      )

      // Whole claimed chunk held by quiet hours → pause (stop client hot-loop).
      if (result.deferred > 0 && result.sent === 0 && result.failed === 0) {
        const paused = await withTenant(session.tid, async (tx) => {
          const next = await pauseDispatchForQuietHours(tx, id, {
            reason: result.lastDeferredReason ?? "",
          })
          await logAudit(tx, session, {
            action: "update",
            entity: "sms_campaign_dispatch_run",
            entityId: id,
            diff: {
              paused: true,
              resumeAt: next.resumeAt,
              deferred: result.deferred,
              dryRun: chunk.dryRun,
            },
          })
          return next
        })
        return NextResponse.json({
          waitMs: 0,
          sent: 0,
          failed: 0,
          deferred: result.deferred,
          done: false,
          paused: true,
          reason: paused.reason,
          resumeAt: paused.resumeAt,
          run: paused,
        })
      }

      const run = await withTenant(session.tid, async (tx) => {
        const next = await finalizeDispatchChunk(tx, id, {
          sent: result.sent,
          failed: result.failed,
          windowStartedAt: chunk.windowStartedAt,
          priorSentInWindow: chunk.sentInWindow,
        })
        await logAudit(tx, session, {
          action: "update",
          entity: "sms_campaign_dispatch_run",
          entityId: id,
          diff: {
            sent: result.sent,
            failed: result.failed,
            deferred: result.deferred,
            dryRun: chunk.dryRun,
          },
        })
        return next
      })

      return NextResponse.json({
        waitMs: 0,
        sent: result.sent,
        failed: result.failed,
        deferred: result.deferred,
        done: run.status === "completed",
        paused: false,
        run,
      })
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      if (error instanceof Error) return jsonError(400, error.message)
      throw error
    }
  },
  [...MARKETING_ROLES],
)
