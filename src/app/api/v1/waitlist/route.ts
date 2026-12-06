import { and, desc, eq, inArray } from "drizzle-orm"
import { NextResponse } from "next/server"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { normalizePhone, storablePhone, toLatinDigits } from "@/lib/digits"
import { waitlistCreateSchema } from "@/lib/schemas"
import { ownerWriteScope } from "@/lib/scope"

const waitlist = schema.waitlistEntries
const patients = schema.patients
const services = schema.serviceCatalog
const providers = schema.providers

const OPEN = ["waiting", "offered"] as const

export const GET = withAuth(async (request, { session }) => {
  const openOnly = new URL(request.url).searchParams.get("open") !== "0"
  const where = openOnly ? inArray(waitlist.status, [...OPEN]) : undefined

  const rows = await withTenant(session.tid, async (tx) => {
    return tx
      .select({
        id: waitlist.id,
        patientId: waitlist.patientId,
        patientName: patients.name,
        name: waitlist.name,
        phone: waitlist.phone,
        serviceId: waitlist.serviceId,
        serviceName: services.name,
        providerId: waitlist.providerId,
        providerName: providers.name,
        note: waitlist.note,
        status: waitlist.status,
        offeredStartsAt: waitlist.offeredStartsAt,
        offeredEndsAt: waitlist.offeredEndsAt,
        appointmentId: waitlist.appointmentId,
        createdAt: waitlist.createdAt,
      })
      .from(waitlist)
      .leftJoin(patients, eq(patients.id, waitlist.patientId))
      .leftJoin(services, eq(services.id, waitlist.serviceId))
      .leftJoin(providers, eq(providers.id, waitlist.providerId))
      .where(where)
      .orderBy(desc(waitlist.createdAt))
      .limit(200)
  })

  return NextResponse.json({ rows })
}, ["management", "secretary"])

export const POST = withAuth(async (request, { session }) => {
  const parsed = waitlistCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  const phone = storablePhone(normalizePhone(toLatinDigits(body.phone)))
  if (!phone) return jsonError(400, "شماره تماس نامعتبر است")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      let patientId = body.patientId ?? null
      if (patientId) {
        const [patient] = await tx
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.id, patientId), ownerWriteScope(session, patients.originLineId)))
          .limit(1)
        if (!patient) throw new HttpError(400, "بیمار پیدا نشد")
      } else {
        // یک تطبیق دقیق روی شماره → وصل خودکار تا پذیرش گیر نکند
        const matches = await tx
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.phone, phone), ownerWriteScope(session, patients.originLineId)))
          .limit(2)
        if (matches.length === 1) patientId = matches[0]!.id
      }
      const [inserted] = await tx
        .insert(waitlist)
        .values({
          tenantId: session.tid,
          patientId,
          name: body.name.trim(),
          phone,
          serviceId: body.serviceId ?? null,
          providerId: body.providerId ?? null,
          note: body.note?.trim() ?? null,
        })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "waitlist_entry",
        entityId: inserted.id,
        diff: { name: inserted.name, phone: inserted.phone, status: inserted.status },
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])