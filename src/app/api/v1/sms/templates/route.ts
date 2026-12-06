// قالب‌های پنج‌گانهٔ پیامک عملیاتی — خواندن/نوشتن در `tenants.config.sms_templates`.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { adminDb, schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_TEMPLATE_KEYS,
  SMS_TEMPLATE_LABELS,
  smsTemplatesOf,
  type SmsTemplateKey,
} from "@/lib/sms-templates"

const tenants = schema.tenants

const patchSchema = z
  .object(
    Object.fromEntries(
      SMS_TEMPLATE_KEYS.map((k) => [k, z.string().trim().min(1).max(500).optional()]),
    ) as Record<SmsTemplateKey, z.ZodOptional<z.ZodString>>,
  )
  .strict()

export const GET = withAuth(async (_request, { session }) => {
  const templates = await withTenant(session.tid, async (tx) => {
    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    return smsTemplatesOf(tenant?.config)
  })
  return NextResponse.json({ templates, defaults: DEFAULT_SMS_TEMPLATES, labels: SMS_TEMPLATE_LABELS })
}, ["management"])

export const PUT = withAuth(async (request, { session }) => {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  const templates = await adminDb.transaction(async (tx) => {
    const [row] = await tx
      .select({ config: tenants.config })
      .from(tenants)
      .where(eq(tenants.id, session.tid))
      .limit(1)
    if (!row) return null

    const current = smsTemplatesOf(row.config)
    const next = { ...current }
    for (const key of SMS_TEMPLATE_KEYS) {
      const v = parsed.data[key]
      if (typeof v === "string" && v.trim()) next[key] = v.trim().slice(0, 500)
    }

    const config = {
      ...((row.config ?? {}) as Record<string, unknown>),
      sms_templates: next,
    }
    await tx.update(tenants).set({ config, updatedAt: new Date() }).where(eq(tenants.id, session.tid))
    await logAudit(tx, session, {
      action: "update",
      entity: "tenant_settings",
      entityId: session.tid,
      diff: { sms_templates: true },
    })
    return next
  })

  if (!templates) return jsonError(404, "کلینیک پیدا نشد")
  return NextResponse.json({ templates, defaults: DEFAULT_SMS_TEMPLATES, labels: SMS_TEMPLATE_LABELS })
}, ["management"])
