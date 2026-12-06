import { and, eq, inArray, sql } from "drizzle-orm"

import { schema, withTenant } from "@/db"
import { HttpError } from "@/lib/api-utils"
import {
  validateSmsDispatchSnapshot,
  type PreparedSmsDispatchRow,
  type SmsConfirmationPayload,
  type SmsDispatchStoredRow,
} from "@/lib/sms-dispatch"

const outbox = schema.smsOutbox

export async function claimConfirmedSmsRows(
  tenantId: string,
  payload: SmsConfirmationPayload,
): Promise<{ rows: PreparedSmsDispatchRow[]; fence: string }> {
  return withTenant(tenantId, async (tx) => {
    // tenants فقط policy خواندن دارد؛ برای قفل ردیفی به مجوز نوشتن تکیه
    // نمی‌کنیم. نبودن تنظیمات tenant خطاست، نه config خالیِ ساختگی.
    const tenantRows = await tx.execute<{ config: unknown }>(sql`
      select config
      from tenants
      where id = current_setting('app.tenant_id')::uuid
    `)
    const tenant = tenantRows.rows[0]
    if (!tenant) throw new HttpError(409, "تنظیمات پیامک این مطب در دسترس نیست")

    // config و ردیف‌ها در snapshot همان statement خوانده می‌شوند. تغییر config
    // هم‌زمان یا پیش از این statement دیده و با digest رد می‌شود، یا پس از نقطهٔ
    // خطی‌شدنِ ادعا رخ می‌دهد. فقط outbox قفل می‌شود.
    const locked = await tx.execute<SmsDispatchStoredRow & { tenantConfig: unknown }>(sql`
      with requested as (
        select value::uuid as id, ordinal
        from json_array_elements_text(${JSON.stringify(payload.ids)}::json)
             with ordinality as requested(value, ordinal)
      )
      select o.id, o.kind, o.to_phone as "toPhone", o.body,
             o.recall_id as "recallId", o.campaign_id as "campaignId",
             o.line_number as "lineNumber", o.status, o.updated_at as "updatedAt",
             t.config as "tenantConfig"
      from requested
      join sms_outbox o on o.id = requested.id
      join tenants t on t.id = current_setting('app.tenant_id')::uuid
      where o.tenant_id = current_setting('app.tenant_id')::uuid
      order by requested.ordinal
      for update of o skip locked
    `)

    const snapshot = validateSmsDispatchSnapshot(
      payload,
      locked.rows,
      locked.rows[0]?.tenantConfig ?? tenant.config,
    )
    if (!snapshot) {
      throw new HttpError(409, "صف یا تنظیمات پیامک پس از پیش‌نمایش تغییر کرده است؛ دوباره تأیید کنید")
    }

    const expectedStatus = payload.mode === "queued" ? "queued" : "failed"
    const latestRowTime = Math.max(...locked.rows.map((row) => new Date(row.updatedAt).getTime()))
    const claimFence = new Date(Math.max(Date.now(), latestRowTime + 1))
    const marked = await tx
      .update(outbox)
      .set({ status: "sending", error: null, updatedAt: claimFence })
      .where(and(inArray(outbox.id, payload.ids), eq(outbox.status, expectedStatus)))
      .returning({ id: outbox.id })

    const markedIds = new Set(marked.map((row) => row.id))
    if (marked.length !== payload.ids.length || payload.ids.some((id) => !markedIds.has(id))) {
      throw new HttpError(409, "همهٔ پیام‌های تأییدشده قابل ادعا نیستند؛ دوباره تأیید کنید")
    }

    return { rows: snapshot.rows, fence: claimFence.toISOString() }
  })
}

export async function heartbeatSmsClaim(
  tenantId: string,
  rows: PreparedSmsDispatchRow[],
  currentFence: string,
): Promise<string> {
  const ids = rows.map((row) => row.id)
  const previous = new Date(currentFence)
  const next = new Date(Math.max(Date.now(), previous.getTime() + 1))
  return withTenant(tenantId, async (tx) => {
    const updated = await tx
      .update(outbox)
      .set({ updatedAt: next })
      .where(
        and(
          inArray(outbox.id, ids),
          eq(outbox.status, "sending"),
          eq(outbox.updatedAt, previous),
        ),
      )
      .returning({ id: outbox.id })
    const updatedIds = new Set(updated.map((row) => row.id))
    if (updated.length !== ids.length || ids.some((id) => !updatedIds.has(id))) {
      throw new HttpError(409, "مالکیت دستهٔ پیامک تغییر کرده است؛ هیچ درخواست تازه‌ای ارسال نشد")
    }
    return next.toISOString()
  })
}
