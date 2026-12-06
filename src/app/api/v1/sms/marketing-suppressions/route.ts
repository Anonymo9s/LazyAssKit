import { desc } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { maskPhone, toMobile } from "@/lib/digits"
import { MARKETING_ROLES } from "@/lib/marketing"

const suppressions = schema.smsMarketingSuppressions

const createSchema = z.object({
  phone: z.string().trim().min(8).max(20),
  reason: z.string().trim().max(200).optional(),
  source: z.string().trim().max(40).optional(),
})

export const GET = withAuth(async (_request, { session }) => {
  const rows = await withTenant(session.tid, async (tx) =>
    tx
      .select({
        id: suppressions.id,
        phone: suppressions.phone,
        reason: suppressions.reason,
        source: suppressions.source,
        createdAt: suppressions.createdAt,
      })
      .from(suppressions)
      .orderBy(desc(suppressions.createdAt))
      .limit(500),
  )
  return NextResponse.json(
    {
      rows: rows.map((r) => ({
        ...r,
        phoneMasked: maskPhone(r.phone),
      })),
    },
    { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  )
}, [...MARKETING_ROLES])

export const POST = withAuth(async (request, { session }) => {
  const parsed = createSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const phone = toMobile(parsed.data.phone)
  if (!phone) return jsonError(400, "شماره موبایل نامعتبر است")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [created] = await tx
        .insert(suppressions)
        .values({
          tenantId: session.tid,
          phone,
          reason: parsed.data.reason ?? null,
          source: parsed.data.source ?? "manual",
          createdBy: session.uid,
        })
        .returning({
          id: suppressions.id,
          phone: suppressions.phone,
          reason: suppressions.reason,
          source: suppressions.source,
          createdAt: suppressions.createdAt,
        })
      await logAudit(tx, session, {
        action: "create",
        entity: "sms_marketing_suppression",
        entityId: created.id,
        diff: { phoneMasked: maskPhone(phone), source: created.source },
      })
      return { ...created, phoneMasked: maskPhone(created.phone) }
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    const msg = error instanceof Error ? error.message : ""
    if (msg.includes("sms_marketing_suppressions_tenant_phone") || msg.includes("unique")) {
      return jsonError(409, "این شماره از قبل در لیست انصراف است")
    }
    throw error
  }
}, [...MARKETING_ROLES])
