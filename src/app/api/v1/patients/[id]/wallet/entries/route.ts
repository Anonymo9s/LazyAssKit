/**
 * T-21: wallet writes (topup/apply/refund/forfeit/adjust/transfer_*).
 * Flag OFF ⇒ 409. appointmentId optional on topup (earmark).
 * Topup/refund cash dual-write uses the same 7-day / closed-day desk gates as deposits.
 */
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { paymentMethod } from "@/db/schema"
import {
  assertDeskLateCashDay,
  isCashDayClosed,
  lockCashDay,
  resolveClosedDayWrite,
} from "@/lib/cash-day"
import { isCashLateEntry } from "@/lib/cash-late-entry"
import { tehranIsoDate } from "@/lib/date"
import { isWalletEnabled, writeWalletEntry } from "@/lib/patient-wallet"
import { isHumanManager } from "@/lib/session"
import { ownerWriteScope } from "@/lib/scope"

const patients = schema.patients
const tenants = schema.tenants

const bodySchema = z.object({
  kind: z.enum([
    "topup",
    "apply",
    "refund",
    "forfeit",
    "adjust",
    "transfer_in",
    "transfer_out",
  ]),
  amount: z.number().int({ error: "مبلغ باید عدد صحیح باشد" }),
  idempotencyKey: z.uuid({ error: "کلید تکرار نامعتبر است" }),
  appointmentId: z.uuid().optional().nullable(),
  visitId: z.uuid().optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
  method: z.enum(paymentMethod.enumValues).optional().nullable(),
  businessDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  lateReason: z.string().trim().max(2000).optional().nullable(),
  /** For transfer_out: counterpart patient receiving transfer_in (same txn). */
  transferToPatientId: z.uuid().optional().nullable(),
  transferInIdempotencyKey: z.uuid().optional().nullable(),
})

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    try {
      const result = await withTenant(session.tid, async (tx) => {
        const [patient] = await tx
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
        if (!patient) throw new HttpError(404, "بیمار پیدا نشد")

        const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
        const enabled = isWalletEnabled(tenant?.config)

        if (body.kind === "transfer_out") {
          if (!body.transferToPatientId || !body.transferInIdempotencyKey) {
            throw new HttpError(400, "انتقال نیاز به مقصد و کلید تکرار مقصد دارد")
          }
          if (body.transferToPatientId === id) {
            throw new HttpError(400, "مقصد انتقال نمی‌تواند همان بیمار باشد")
          }
          const abs = Math.abs(body.amount)
          const counterpart = body.transferToPatientId
          const out = await writeWalletEntry(tx, {
            tenantId: session.tid,
            patientId: id,
            kind: "transfer_out",
            amount: abs,
            reason: body.reason,
            idempotencyKey: body.idempotencyKey,
            createdBy: session.uid,
            session,
            walletEnabled: enabled,
            alsoLockPatientIds: [counterpart],
          })
          const inn = await writeWalletEntry(tx, {
            tenantId: session.tid,
            patientId: counterpart,
            kind: "transfer_in",
            amount: abs,
            reason: body.reason,
            idempotencyKey: body.transferInIdempotencyKey,
            createdBy: session.uid,
            session,
            walletEnabled: enabled,
            alsoLockPatientIds: [id],
          })
          await logAudit(
            tx,
            { tid: session.tid, uid: session.uid },
            {
              action: "wallet.transfer",
              entity: "patient",
              entityId: id,
              diff: {
                to: body.transferToPatientId,
                amount: abs,
                outId: out.entry.id,
                inId: inn.entry.id,
              },
            },
          )
          return { out: out.entry, in: inn.entry, created: out.created || inn.created }
        }

        let lateEntry = false
        let lateReason: string | null = null
        if (body.kind === "topup" || body.kind === "refund") {
          const today = tehranIsoDate(new Date())
          const cashDay = body.businessDay ?? today
          const manager = isHumanManager(session)
          // Match deposit desk window: secretary ≤7 days with reason; older = manager.
          const deskWhy = assertDeskLateCashDay({
            cashDay,
            today,
            manager,
            lateReason: body.lateReason ?? body.reason,
          })
          await lockCashDay(tx, session.tid, cashDay, true)
          // Deposit-style: secretary cannot write a still-closed day without reopen.
          if (!manager && (await isCashDayClosed(tx, cashDay))) {
            throw new HttpError(409, "صندوق این روز بسته شده است؛ اول «بازکردن صندوق» را بزنید")
          }
          const closedWrite = await resolveClosedDayWrite({
            tx,
            cashDay,
            today,
            manager,
            lateEntryEnabled: isCashLateEntry(tenant?.config),
            lateReason: body.lateReason ?? body.reason,
            deskWhy,
          })
          lateEntry = closedWrite.lateEntry
          lateReason = closedWrite.lateEntry ? closedWrite.lateWhy : null
        }

        const written = await writeWalletEntry(tx, {
          tenantId: session.tid,
          patientId: id,
          kind: body.kind,
          amount: body.kind === "adjust" ? body.amount : Math.abs(body.amount),
          appointmentId: body.appointmentId,
          visitId: body.visitId,
          reason: body.reason,
          idempotencyKey: body.idempotencyKey,
          createdBy: session.uid,
          session,
          method: body.method ?? null,
          businessDay: body.businessDay ?? null,
          walletEnabled: enabled,
          lateEntry,
          lateReason,
        })
        if (written.created) {
          await logAudit(
            tx,
            { tid: session.tid, uid: session.uid },
            {
              action: `wallet.${body.kind}`,
              entity: "patient",
              entityId: id,
              diff: {
                entryId: written.entry.id,
                amount: written.entry.amount,
                kind: body.kind,
                reason: body.reason ?? null,
                appointmentId: body.appointmentId ?? null,
              },
            },
          )
        }
        return { entry: written.entry, created: written.created }
      })
      return NextResponse.json(result, { status: result.created === false ? 200 : 201 })
    } catch (e) {
      if (e instanceof HttpError) return jsonError(e.status, e.message, e.code)
      throw e
    }
  },
)
