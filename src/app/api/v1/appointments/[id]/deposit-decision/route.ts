/**
 * ص2: manager-only no-show deposit decision (refund | retain | partial_refund).
 * T-21 phase 2: when walletEnabledAt ON, maps to wallet refund/forfeit instead.
 */
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { applyDepositDecision } from "@/lib/cash-deposit-write"
import { isWalletEnabled, sumEarmarkedTopupForAppointment } from "@/lib/patient-wallet"
import { shouldUseWalletDepositCancel } from "@/lib/patient-wallet-cutover"
import { applyWalletDepositDecision } from "@/lib/patient-wallet-deposit"
import { ownerWriteScope } from "@/lib/scope"
import { isHumanManager } from "@/lib/session"

const appts = schema.appointments
const patients = schema.patients
const tenants = schema.tenants

const bodySchema = z.object({
  outcome: z.enum(["refund", "retain", "partial_refund"], {
    error: "نتیجهٔ تصمیم بیعانه نامعتبر است",
  }),
  amount: z
    .int({ error: "مبلغ باید عدد صحیح باشد" })
    .positive({ error: "مبلغ عودت باید مثبت باشد" })
    .optional(),
  reason: z
    .string()
    .trim()
    .min(1, { error: "دلیل تصمیم بیعانه الزامی است" })
    .max(500, { error: "دلیل تصمیم بیش از حد بلند است" }),
})

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    if (!isHumanManager(session)) {
      return jsonError(403, "تصمیم بیعانهٔ غیبت فقط با حساب مدیر انجام می‌شود")
    }
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }
    const body = parsed.data

    try {
      const result = await withTenant(session.tid, async (tx) => {
        const [current] = await tx
          .select({
            id: appts.id,
            patientId: appts.patientId,
            status: appts.status,
            startsAt: appts.startsAt,
            prepaidAmount: appts.prepaidAmount,
            custom: appts.custom,
          })
          .from(appts)
          .innerJoin(patients, eq(patients.id, appts.patientId))
          .where(and(eq(appts.id, id), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
          .for("update", { of: appts })
        if (!current) throw new HttpError(404, "نوبت پیدا نشد")
        if (current.status !== "no_show") {
          throw new HttpError(409, "تصمیم بیعانه فقط برای نوبت غیبت مجاز است")
        }

        const [tenantCfg] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
        const walletOn = isWalletEnabled(tenantCfg?.config)
        const earmarked = await sumEarmarkedTopupForAppointment(tx, id)
        const useWallet = shouldUseWalletDepositCancel({
          walletEnabled: walletOn,
          custom: current.custom,
          earmarked,
        })

        const applied = useWallet
          ? await applyWalletDepositDecision(tx, {
              session,
              patientId: current.patientId,
              appointmentId: id,
              appointmentStartsAt: current.startsAt,
              custom: current.custom as Record<string, unknown> | null,
              outcome: body.outcome,
              amount: body.amount,
              reason: body.reason,
              walletEnabled: true,
            })
          : await applyDepositDecision(tx, {
              session,
              appointmentId: id,
              appointmentStartsAt: current.startsAt,
              custom: current.custom as Record<string, unknown> | null,
              prepaidAmount: current.prepaidAmount ?? 0,
              outcome: body.outcome,
              amount: body.amount,
              reason: body.reason,
            })

        const [updated] = await tx
          .update(appts)
          .set({
            prepaidAmount: applied.prepaidAmount,
            custom: applied.custom,
            updatedAt: new Date(),
          })
          .where(eq(appts.id, id))
          .returning({
            id: appts.id,
            status: appts.status,
            prepaidAmount: appts.prepaidAmount,
            custom: appts.custom,
          })

        return {
          appointment: updated,
          refundId: "refundId" in applied ? applied.refundId : null,
          created: applied.created,
          outcome: body.outcome,
          via: useWallet ? "wallet" : "deposit",
        }
      })
      return NextResponse.json(result)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
)
