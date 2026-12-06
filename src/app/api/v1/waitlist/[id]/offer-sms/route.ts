import { and, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { formatJalaliLong, formatTehranTime } from "@/lib/date"
import { toPersianDigits } from "@/lib/digits"
import { serviceLineOf, smsBrandName } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import { renderSmsTemplate, smsTemplatesOf } from "@/lib/sms-templates"

const waitlist = schema.waitlistEntries
const outbox = schema.smsOutbox
const providers = schema.providers

export const POST = withAuth<{ params: Promise<{ id: string }> }>(async (_request, { params, session }) => {
  if (session.uid === null) return jsonError(403, "صف فقط با حساب کاربری")
  const { id } = await params
  if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [entry] = await tx
        .select({
          id: waitlist.id,
          name: waitlist.name,
          phone: waitlist.phone,
          status: waitlist.status,
          offeredStartsAt: waitlist.offeredStartsAt,
          providerId: waitlist.providerId,
        })
        .from(waitlist)
        .where(eq(waitlist.id, id))
        .limit(1)
        .for("update")
      if (!entry) throw new HttpError(404, "ردیف صف پیدا نشد")
      if (entry.status !== "offered" || !entry.offeredStartsAt) {
        throw new HttpError(409, "ابتدا زمان را پیشنهاد دهید")
      }
      const providerName = entry.providerId
        ? (
            await tx
              .select({ name: providers.name })
              .from(providers)
              .where(eq(providers.id, entry.providerId))
              .limit(1)
          )[0]?.name
        : null

      const [tenant] = await tx
        .select({ name: schema.tenants.name, config: schema.tenants.config })
        .from(schema.tenants)
        .limit(1)
      if (!isAutoSmsEnabled(tenant?.config, "waitlist_offer")) {
        throw new HttpError(409, "پیامک صف انتظار در تنظیمات خاموش است")
      }
      const template = smsTemplatesOf(tenant?.config).waitlist_offer
      const body =
        renderSmsTemplate(template, {
          name: entry.name,
          clinic: smsBrandName(tenant?.name),
          provider: providerName ? ` با ${providerName}` : "",
          date: formatJalaliLong(entry.offeredStartsAt),
          time: toPersianDigits(formatTehranTime(entry.offeredStartsAt)),
        }) || template

      const line = serviceLineOf(tenant?.config)
      const inserted = await tx
        .insert(outbox)
        .values(
          smsOutboxValues({
            tenantId: session.tid,
            kind: "waitlist_offer",
            toPhone: entry.phone,
            body,
            lineNumber: line,
            waitlistId: id,
            createdBy: session.uid,
            status: "queued" as const,
          }),
        )
        .onConflictDoNothing({
          target: [outbox.waitlistId],
          where: sql`waitlist_id is not null`,
        })
        .returning({ id: outbox.id })

      const outboxId =
        inserted[0]?.id ??
        (
          await tx
            .select({ id: outbox.id })
            .from(outbox)
            .where(and(eq(outbox.waitlistId, id), eq(outbox.kind, "waitlist_offer")))
            .limit(1)
        )[0]?.id

      if (!outboxId) throw new HttpError(500, "صف پیامک ساخته نشد")

      await logAudit(tx, session, {
        action: "create",
        entity: "sms_outbox",
        entityId: outboxId,
        diff: { kind: "waitlist_offer", waitlistId: id, status: "queued" },
      })

      return { outboxId, body, status: "queued" as const }
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
}, ["management", "secretary"])