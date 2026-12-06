import { sql } from "drizzle-orm"
import { NextResponse } from "next/server"

import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { smsAgentTokenId } from "@/lib/token-context"
import {
  estimateQueuedCampaignCost,
  listQueuedCampaignIds,
  queueFingerprint,
} from "@/lib/sms-campaign-dispatch"
import {
  buildSmsDispatchSnapshot,
  canDispatchSms,
  issueSmsConfirmation,
  SMS_CAMPAIGN_LIMIT,
  SMS_OPERATIONAL_LIMIT,
  SMS_STALE_CLAIM_MINUTES,
  smsPreviewSchema,
  type SmsDispatchScope,
  type SmsDispatchStoredRow,
} from "@/lib/sms-dispatch"
import { createHash } from "node:crypto"

const tenants = schema.tenants

function scopeSql(scope: SmsDispatchScope, campaignId: string | null) {
  return scope === "campaign"
    ? sql`kind = 'campaign' and campaign_id = ${campaignId}`
    : sql`kind <> 'campaign' and campaign_id is null`
}

export const POST = withAuth(async (request, { session }) => {
  const parsed = smsPreviewSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }

  const input = parsed.data
  // نشستِ توکن کاربر ندارد؛ تأیید به خودِ همان توکن گره می‌خورد
  const tokenId = session.uid ? null : smsAgentTokenId()
  const userId = session.uid ?? tokenId
  if (!userId || !canDispatchSms(session, input.scope, tokenId)) {
    return jsonError(403, "دسترسی لازم برای تأیید این ارسال را ندارید")
  }

  const campaignId = input.scope === "campaign" ? (input.campaignId ?? null) : null
  const scope = scopeSql(input.scope, campaignId)
  const limit = input.scope === "campaign" ? SMS_CAMPAIGN_LIMIT : SMS_OPERATIONAL_LIMIT

  const preview = await withTenant(session.tid, async (tx) => {
    // ادعای مرده هرگز دوباره queued نمی‌شود. بازیابی فقط در همان دامنه‌ای است
    // که آدم اکنون باز کرده؛ retry همچنان شناسهٔ صریح و تأیید تازه می‌خواهد.
    await tx.execute(sql`
      update sms_outbox
      set status = 'failed',
          error = 'ارسال ناتمام ماند (فرآیند قطع شد)',
          updated_at = now()
      where tenant_id = current_setting('app.tenant_id')::uuid
        and ${scope}
        and status = 'sending'
        and updated_at < now() - ${SMS_STALE_CLAIM_MINUTES} * interval '1 minute'
    `)

    const [tenant] = await tx.select({ config: tenants.config }).from(tenants).limit(1)
    let rows: SmsDispatchStoredRow[]
    let queuedTotal: number

    if (input.mode === "retry") {
      const ids = input.ids ?? []
      const selected = await tx.execute<SmsDispatchStoredRow>(sql`
        with requested as (
          select value::uuid as id, ordinal
          from json_array_elements_text(${JSON.stringify(ids)}::json)
               with ordinality as requested(value, ordinal)
        )
        select o.id, o.kind, o.to_phone as "toPhone", o.body,
               o.recall_id as "recallId", o.campaign_id as "campaignId",
               o.line_number as "lineNumber", o.status, o.updated_at as "updatedAt"
        from requested
        join sms_outbox o on o.id = requested.id
        where o.tenant_id = current_setting('app.tenant_id')::uuid
          and ${scope}
          and o.status = 'failed'
        order by requested.ordinal
      `)
      rows = selected.rows
      queuedTotal = rows.length
      if (rows.length !== ids.length || rows.some((row, index) => row.id !== ids[index])) {
        return { conflict: true as const }
      }
    } else if (input.dispatchAll && input.scope === "campaign" && campaignId) {
      const ids = await listQueuedCampaignIds(tx, campaignId)
      const cost = await estimateQueuedCampaignCost(tx, campaignId, tenant?.config ?? {})
      const fingerprint = queueFingerprint(ids)
      const rowDigest = createHash("sha256")
        .update(JSON.stringify({ fingerprint, count: ids.length, cost }))
        .digest("hex")
      return {
        conflict: false as const,
        runAll: true as const,
        rows: [] as SmsDispatchStoredRow[],
        queuedTotal: ids.length,
        fingerprint,
        cost,
        rowDigest,
        config: tenant?.config ?? {},
      }
    } else {
      const selected = await tx.execute<SmsDispatchStoredRow>(sql`
        select id, kind, to_phone as "toPhone", body,
               recall_id as "recallId", campaign_id as "campaignId",
               line_number as "lineNumber", status, updated_at as "updatedAt"
        from sms_outbox
        where tenant_id = current_setting('app.tenant_id')::uuid
          and ${scope}
          and status = 'queued'
        order by created_at, id
        limit ${limit}
      `)
      rows = selected.rows
      const total = await tx.execute<{ count: string }>(sql`
        select count(*)::text as count
        from sms_outbox
        where tenant_id = current_setting('app.tenant_id')::uuid
          and ${scope}
          and status = 'queued'
      `)
      queuedTotal = Number(total.rows[0]?.count ?? 0)
    }

    return { conflict: false as const, runAll: false as const, rows, queuedTotal, config: tenant?.config ?? {} }
  })

  if (preview.conflict) {
    return jsonError(409, "فهرست انتخاب‌شده دیگر برای ارسال دوباره آماده نیست؛ آن را تازه کنید")
  }

  if ("runAll" in preview && preview.runAll) {
    const issued = issueSmsConfirmation({
      tenantId: session.tid,
      userId,
      actor: session.uid ? "user" : "token",
      scope: input.scope,
      campaignId,
      mode: input.mode,
      ids: [],
      runAll: true,
      queueFingerprint: preview.fingerprint,
      queueCount: preview.queuedTotal,
      rowDigest: preview.rowDigest,
    })
    return NextResponse.json({
      count: preview.queuedTotal,
      parts: preview.cost.parts,
      estimatedRials: preview.cost.estimatedRials,
      unknownPriceCount: preview.cost.unknownPriceCount,
      queuedTotal: preview.queuedTotal,
      dispatchAll: true,
      expiresAt: issued.expiresAt,
      confirmationToken: issued.confirmationToken,
    })
  }

  if (!("rows" in preview) || !preview.rows) {
    return jsonError(409, "پیش‌نمایش نامعتبر است")
  }

  const snapshot = buildSmsDispatchSnapshot(preview.rows, input.scope, preview.config)
  const issued = issueSmsConfirmation({
    tenantId: session.tid,
    userId,
    actor: session.uid ? "user" : "token",
    scope: input.scope,
    campaignId,
    mode: input.mode,
    ids: preview.rows.map((row) => row.id),
    rowDigest: snapshot.digest,
  })

  return NextResponse.json({
    count: preview.rows.length,
    parts: snapshot.parts,
    estimatedRials: snapshot.estimatedRials,
    unknownPriceCount: snapshot.unknownPriceCount,
    queuedTotal: preview.queuedTotal,
    dispatchAll: false,
    expiresAt: issued.expiresAt,
    confirmationToken: issued.confirmationToken,
  })
}, ["management", "secretary", "sales"])
