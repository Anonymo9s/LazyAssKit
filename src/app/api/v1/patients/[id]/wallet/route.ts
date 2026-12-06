/**
 * T-21: wallet balance + open held deposit for patient file.
 * Flag OFF ⇒ 409 wallet_disabled. Providers/line ⇒ 403 without balance.
 */
import { and, desc, eq, ne } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { readDepositCustom } from "@/lib/cash-deposit"
import { isWalletEnabled, readWalletBalanceForSession } from "@/lib/patient-wallet"
import { ownerScope } from "@/lib/scope"

const patients = schema.patients
const entries = schema.patientWalletEntries
const appts = schema.appointments
const tenants = schema.tenants

export const GET = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  try {
    const result = await withTenant(session.tid, async (tx) => {
      const [patient] = await tx
        .select({ id: patients.id })
        .from(patients)
        .where(and(eq(patients.id, id), ownerScope(session, patients.originLineId)))
        .limit(1)
      if (!patient) throw new HttpError(404, "بیمار پیدا نشد")

      const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
      const enabled = isWalletEnabled(tenant?.config)
      const balance = await readWalletBalanceForSession(tx, {
        patientId: id,
        session,
        walletEnabled: enabled,
      })
      const openAppts = await tx
        .select({ prepaidAmount: appts.prepaidAmount, custom: appts.custom })
        .from(appts)
        .where(and(eq(appts.patientId, id), ne(appts.status, "canceled")))
      let held = 0
      for (const row of openAppts) {
        const d = readDepositCustom(row.custom)
        if (d.phase !== "held" && d.phase !== "pending_no_show") continue
        held += d.amount > 0 ? d.amount : row.prepaidAmount > 0 ? row.prepaidAmount : 0
      }
      const recent = await tx
        .select({
          id: entries.id,
          kind: entries.kind,
          amount: entries.amount,
          appointmentId: entries.appointmentId,
          visitId: entries.visitId,
          reason: entries.reason,
          createdAt: entries.createdAt,
        })
        .from(entries)
        .where(eq(entries.patientId, id))
        .orderBy(desc(entries.createdAt))
        .limit(50)
      return { balance, held, entries: recent, enabled: true }
    })
    return NextResponse.json(result)
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.status, e.message, e.code)
    throw e
  }
})
