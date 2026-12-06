import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { z } from "zod"

import type { UserRole } from "./session"
import {
  lineRolesOf,
  sendSms,
  sendSmsBulk,
  smsCategoryForKind,
  smsSegments,
  type BulkResult,
  type SmsLineRoles,
  type SmsSendPolicyOptions,
  type SmsSendResult,
} from "./sms"
import { isSmsQuietHoursFailure } from "./sms-policy"
import { isLegacySmsKind, RETIRED_SMS_KIND_ERROR } from "./sms-kinds"

export const SMS_DISPATCH_TTL_SECONDS = 5 * 60
export const SMS_OPERATIONAL_LIMIT = 50
export const SMS_CAMPAIGN_LIMIT = 500
export const SMS_STALE_CLAIM_MINUTES = 10
const SMS_BULK_CHUNK = 100
const TOKEN_PURPOSE = "vishnu.sms-dispatch.confirmation.v1"

export type SmsDispatchScope = "operational" | "campaign"
export type SmsDispatchMode = "queued" | "retry"
export type SmsDispatchStatus = "queued" | "sent" | "failed" | "sending"

export const smsPreviewSchema = z
  .object({
    scope: z.enum(["operational", "campaign"]),
    campaignId: z.uuid().optional(),
    mode: z.enum(["queued", "retry"]),
    ids: z.array(z.uuid()).max(SMS_CAMPAIGN_LIMIT).optional(),
    /**
     * کمپین: پیش‌نمایش کل صف + توکن runAll برای ارسال تدریجی پس از یک تأیید
     * (Phase 2). operational نادیده.
     */
    dispatchAll: z.boolean().optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.scope === "campaign" && !input.campaignId) {
      ctx.addIssue({ code: "custom", path: ["campaignId"], message: "شناسهٔ کمپین لازم است" })
    }
    if (input.scope === "operational" && input.campaignId) {
      ctx.addIssue({ code: "custom", path: ["campaignId"], message: "شناسهٔ کمپین در این دامنه مجاز نیست" })
    }
    if (input.dispatchAll && input.scope !== "campaign") {
      ctx.addIssue({ code: "custom", path: ["dispatchAll"], message: "ارسال کامل فقط برای کمپین است" })
    }
    if (input.dispatchAll && input.mode !== "queued") {
      ctx.addIssue({ code: "custom", path: ["dispatchAll"], message: "ارسال کامل فقط برای حالت صف است" })
    }
    if (input.mode === "retry" && !input.ids?.length) {
      ctx.addIssue({ code: "custom", path: ["ids"], message: "برای ارسال دوباره، شناسهٔ ردیف‌ها لازم است" })
    }
    if (input.mode === "queued" && input.ids !== undefined) {
      ctx.addIssue({ code: "custom", path: ["ids"], message: "شناسهٔ دستی فقط برای ارسال دوباره مجاز است" })
    }
    const limit = input.scope === "campaign" ? SMS_CAMPAIGN_LIMIT : SMS_OPERATIONAL_LIMIT
    if ((input.ids?.length ?? 0) > limit) {
      ctx.addIssue({ code: "custom", path: ["ids"], message: `حداکثر ${limit} ردیف مجاز است` })
    }
    if (input.ids && new Set(input.ids).size !== input.ids.length) {
      ctx.addIssue({ code: "custom", path: ["ids"], message: "شناسهٔ تکراری مجاز نیست" })
    }
  })

export const smsSendConfirmationSchema = z
  .object({
    confirmationToken: z.string().min(1).max(32_768),
    /** مهرِ مدیر انسانی برای ارسال با توکن؛ نشستِ انسانی لازم ندارد */
    confirmation: z.string().min(1).max(32_768).optional(),
  })
  .strict()

export type SmsPreviewInput = z.infer<typeof smsPreviewSchema>

export type SmsDispatchStoredRow = {
  id: string
  kind: string
  toPhone: string
  body: string
  recallId: string | null
  campaignId: string | null
  lineNumber: string | null
  status: SmsDispatchStatus
  updatedAt: Date | string
}

export type PreparedSmsDispatchRow = SmsDispatchStoredRow & {
  sender: string
  parts: number
}

const confirmationPayloadSchema = z
  .object({
    tenantId: z.uuid(),
    userId: z.uuid(),
    /** `token` یعنی `userId` شناسهٔ توکنِ `baryon` است، نه کاربر */
    actor: z.enum(["user", "token"]),
    scope: z.enum(["operational", "campaign"]),
    campaignId: z.uuid().nullable(),
    mode: z.enum(["queued", "retry"]),
    ids: z.array(z.uuid()).max(SMS_CAMPAIGN_LIMIT),
    /** Phase 2: کل صف کمپین — ids خالی؛ اثرانگشت+تعداد الزامی */
    runAll: z.boolean().optional(),
    queueFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    queueCount: z.number().int().positive().optional(),
    rowDigest: z.string().regex(/^[a-f0-9]{64}$/),
    exp: z.number().int().positive(),
  })
  .strict()
  .superRefine((payload, ctx) => {
    if (payload.scope === "campaign" && !payload.campaignId) {
      ctx.addIssue({ code: "custom", path: ["campaignId"], message: "campaignId is required" })
    }
    if (payload.scope === "operational" && payload.campaignId !== null) {
      ctx.addIssue({ code: "custom", path: ["campaignId"], message: "campaignId is not allowed" })
    }
    if (payload.runAll) {
      if (payload.scope !== "campaign" || !payload.campaignId) {
        ctx.addIssue({ code: "custom", path: ["runAll"], message: "runAll requires campaign" })
      }
      if (payload.ids.length !== 0) {
        ctx.addIssue({ code: "custom", path: ["ids"], message: "runAll must not embed ids" })
      }
      if (!payload.queueFingerprint || !payload.queueCount) {
        ctx.addIssue({ code: "custom", path: ["queueFingerprint"], message: "runAll fingerprint required" })
      }
      return
    }
    const limit = payload.scope === "campaign" ? SMS_CAMPAIGN_LIMIT : SMS_OPERATIONAL_LIMIT
    if (
      payload.ids.length === 0 ||
      payload.ids.length > limit ||
      new Set(payload.ids).size !== payload.ids.length
    ) {
      ctx.addIssue({ code: "custom", path: ["ids"], message: "invalid ids" })
    }
  })

export type SmsConfirmationPayload = z.infer<typeof confirmationPayloadSchema>

type ConfirmationInput = Omit<SmsConfirmationPayload, "exp">

function confirmationSecret(): string {
  const secret = process.env.SESSION_SECRET
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET تنظیم نشده یا کوتاه‌تر از ۳۲ کاراکتر است")
  }
  return secret
}

function signConfirmationBody(body: string): Buffer {
  return createHmac("sha256", confirmationSecret())
    .update(TOKEN_PURPOSE)
    .update("\0")
    .update(body)
    .digest()
}

export function issueSmsConfirmation(
  input: ConfirmationInput,
  nowMs = Date.now(),
): { confirmationToken: string; expiresAt: string; payload: SmsConfirmationPayload } {
  const payload = confirmationPayloadSchema.parse({
    ...input,
    exp: Math.floor(nowMs / 1000) + SMS_DISPATCH_TTL_SECONDS,
  })
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const signature = signConfirmationBody(body).toString("base64url")
  return {
    confirmationToken: `${body}.${signature}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  }
}

export type SmsConfirmationVerification =
  | { ok: true; payload: SmsConfirmationPayload }
  | { ok: false; reason: "invalid" | "expired" }

export function verifySmsConfirmation(
  token: string | undefined,
  nowMs = Date.now(),
): SmsConfirmationVerification {
  const parts = token?.split(".") ?? []
  if (parts.length !== 2) return { ok: false, reason: "invalid" }
  const [body, signature] = parts
  if (!body || !signature) return { ok: false, reason: "invalid" }

  const expected = Buffer.from(signConfirmationBody(body).toString("base64url"), "utf8")
  const given = Buffer.from(signature, "utf8")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "invalid" }
  }

  try {
    if (Buffer.from(body, "base64url").toString("base64url") !== body) {
      return { ok: false, reason: "invalid" }
    }
    const parsed = confirmationPayloadSchema.safeParse(
      JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
    )
    if (!parsed.success) return { ok: false, reason: "invalid" }
    if (parsed.data.exp <= Math.floor(nowMs / 1000)) return { ok: false, reason: "expired" }
    return { ok: true, payload: parsed.data }
  } catch {
    return { ok: false, reason: "invalid" }
  }
}

export function confirmationMatchesContext(
  payload: SmsConfirmationPayload,
  expected: {
    tenantId: string
    userId: string
    actor: "user" | "token"
    scope?: SmsDispatchScope
    campaignId?: string | null
  },
): boolean {
  return (
    payload.tenantId === expected.tenantId &&
    payload.userId === expected.userId &&
    payload.actor === expected.actor &&
    (expected.scope === undefined || payload.scope === expected.scope) &&
    (expected.campaignId === undefined || payload.campaignId === expected.campaignId)
  )
}

/**
 * توکنِ `baryon` / Vishnu Keeper می‌تواند پیش‌نمایش بگیرد و (با مهرِ جداگانهٔ
 * مدیر انسانی — `POST /sms/send-confirmations`) ارسال کند. خودِ توکن مهر نیست؛
 * مثل `vishnu_write`، `confirm:true` کافی نیست.
 */
export function canDispatchSms(
  session: { uid: string | null; role: UserRole },
  scope: SmsDispatchScope,
  tokenId: string | null = null,
): boolean {
  if (session.uid === null) return tokenId !== null && session.role === "management"
  if (session.role === "management") return true
  return scope === "operational" ? session.role === "secretary" : session.role === "sales"
}

function effectiveSender(
  row: SmsDispatchStoredRow,
): string {
  // line_number is the enqueue-time historical snapshot. Rows predating that
  // column used SMS_SENDER at send time; current tenant role configuration must
  // never rewrite their history.
  return row.lineNumber || process.env.SMS_SENDER || ""
}

function canonicalLineRoles(roles: SmsLineRoles) {
  return {
    serviceLine: roles.serviceLine,
    marketingLine: roles.marketingLine,
    partPrice: Object.entries(roles.partPrice).sort(([left], [right]) => left.localeCompare(right)),
  }
}

export type SmsDispatchSnapshot = {
  rows: PreparedSmsDispatchRow[]
  digest: string
  parts: number
  estimatedRials: number | null
  unknownPriceCount: number
}

/**
 * The digest deliberately hashes PII instead of putting it in the token. It also
 * binds every pricing/sender input, so a five-minute-old confirmation cannot be
 * reused after either a row or tenant SMS configuration changes.
 */
/** Body used for segment/cost preview — raw outbox text (no automatic footer). */
export function previewSmsBody(
  row: SmsDispatchStoredRow,
  _tenantConfig: unknown,
): string {
  void _tenantConfig
  return row.body
}

export function buildSmsDispatchSnapshot(
  rows: SmsDispatchStoredRow[],
  scope: SmsDispatchScope,
  tenantConfig: unknown,
): SmsDispatchSnapshot {
  const roles = lineRolesOf(tenantConfig)
  const prepared = rows.map((row) => {
    const sender = effectiveSender(row)
    const previewBody = previewSmsBody(row, tenantConfig)
    return {
      ...row,
      sender,
      parts: smsSegments(previewBody),
    }
  })
  const digestInput = {
    scope,
    lineRoles: canonicalLineRoles(roles),
    rows: prepared.map((row) => ({
      id: row.id,
      kind: row.kind,
      recipient: row.toPhone,
      body: row.body,
      previewBody: previewSmsBody(row, tenantConfig),
      sender: row.sender,
      status: row.status,
      campaignId: row.campaignId,
      updatedAt: new Date(row.updatedAt).toISOString(),
      parts: row.parts,
    })),
  }
  const digest = createHash("sha256").update(JSON.stringify(digestInput)).digest("hex")

  let estimatedRials = 0
  let unknownPriceCount = 0
  let parts = 0
  for (const row of prepared) {
    parts += row.parts
    const price = roles.partPrice[row.sender]
    if (price === undefined) unknownPriceCount += row.parts
    else estimatedRials += price * row.parts
  }

  return {
    rows: prepared,
    digest,
    parts,
    estimatedRials: unknownPriceCount > 0 ? null : estimatedRials,
    unknownPriceCount,
  }
}

export function signedRowsMatch(
  payload: SmsConfirmationPayload,
  rows: SmsDispatchStoredRow[],
): boolean {
  if (rows.length !== payload.ids.length) return false
  const expectedStatus: SmsDispatchStatus = payload.mode === "queued" ? "queued" : "failed"
  return rows.every((row, index) => {
    if (row.id !== payload.ids[index] || row.status !== expectedStatus) return false
    if (payload.scope === "operational") {
      return row.kind !== "campaign" && row.campaignId === null
    }
    return row.kind === "campaign" && row.campaignId === payload.campaignId
  })
}

export function validateSmsDispatchSnapshot(
  payload: SmsConfirmationPayload,
  rows: SmsDispatchStoredRow[],
  tenantConfig: unknown,
): SmsDispatchSnapshot | null {
  if (!signedRowsMatch(payload, rows)) return null
  const snapshot = buildSmsDispatchSnapshot(rows, payload.scope, tenantConfig)
  return snapshot.digest === payload.rowDigest ? snapshot : null
}

type DeliveryCallbacks = {
  beforeProviderRequest?: (remainingRows: PreparedSmsDispatchRow[]) => Promise<string | undefined>
  onAccepted: (
    rows: PreparedSmsDispatchRow[],
    providerIds: (string | null)[],
    fence: string | undefined,
    texts: string[],
  ) => Promise<void>
  onRejected: (
    rows: PreparedSmsDispatchRow[],
    error: string,
    fence: string | undefined,
  ) => Promise<void>
  /** Quiet-hours (and future policy holds): restore queued; do not mark failed. */
  onDeferred?: (
    rows: PreparedSmsDispatchRow[],
    error: string,
    fence: string | undefined,
  ) => Promise<void>
  sendSingle?: (
    to: string,
    body: string,
    line?: string | null,
    policy?: SmsSendPolicyOptions,
  ) => Promise<SmsSendResult>
  sendBulk?: (
    mobiles: string[],
    body: string,
    line?: string | null,
    policy?: SmsSendPolicyOptions,
  ) => Promise<BulkResult>
}

function policyForRow(row: PreparedSmsDispatchRow, now: Date): SmsSendPolicyOptions {
  return {
    now,
    category: smsCategoryForKind(row.kind),
  }
}

/** Provider success means accepted, not delivered; delivery receipts are separate. */
export async function deliverSmsDispatchRows(
  rows: PreparedSmsDispatchRow[],
  callbacks: DeliveryCallbacks,
  options: { now?: Date } = {},
): Promise<{ sent: number; failed: number; deferred: number; lastDeferredReason: string | null }> {
  const sendSingle = callbacks.sendSingle ?? sendSms
  const sendBulk = callbacks.sendBulk ?? sendSmsBulk
  let sent = 0
  let failed = 0
  let deferred = 0
  let lastDeferredReason: string | null = null

  const requests: { rows: PreparedSmsDispatchRow[]; bulk: boolean }[] = []

  const campaignGroups = new Map<string, PreparedSmsDispatchRow[]>()
  for (const row of rows.filter((candidate) => candidate.campaignId !== null)) {
    const key = JSON.stringify([row.campaignId, row.sender, row.body])
    const group = campaignGroups.get(key)
    if (group) group.push(row)
    else campaignGroups.set(key, [row])
  }

  for (const group of campaignGroups.values()) {
    for (let index = 0; index < group.length; index += SMS_BULK_CHUNK) {
      requests.push({ rows: group.slice(index, index + SMS_BULK_CHUNK), bulk: true })
    }
  }
  for (const row of rows.filter((candidate) => candidate.campaignId === null)) {
    requests.push({ rows: [row], bulk: false })
  }

  let remaining = requests.flatMap((request) => request.rows)
  for (const request of requests) {
    // Heartbeat every not-yet-attempted signed ID immediately before each
    // network request. The returned fence is then required by finalization.
    const fence = await callbacks.beforeProviderRequest?.([...remaining])
    // Re-read clock after heartbeat so a long batch cannot slip past quiet hours.
    const now = options.now ?? new Date()
    const chunk = request.rows
    // Retired kinds (e.g. payment_receipt): fail without provider HTTP.
    if (chunk.some((row) => isLegacySmsKind(row.kind))) {
      await callbacks.onRejected(chunk, RETIRED_SMS_KIND_ERROR, fence)
      failed += chunk.length
      const completed = new Set(chunk.map((row) => row.id))
      remaining = remaining.filter((row) => !completed.has(row.id))
      continue
    }
    const policy = policyForRow(chunk[0], now)
    if (request.bulk) {
      const result = await sendBulk(
        chunk.map((row) => row.toPhone),
        chunk[0].body,
        chunk[0].sender || null,
        policy,
      )
      if (result.ok) {
        const text = result.text ?? chunk[0].body
        await callbacks.onAccepted(
          chunk,
          result.ids,
          fence,
          chunk.map(() => text),
        )
        sent += chunk.length
      } else if (isSmsQuietHoursFailure(result) && callbacks.onDeferred) {
        await callbacks.onDeferred(chunk, result.error, fence)
        deferred += chunk.length
        lastDeferredReason = result.error
      } else {
        await callbacks.onRejected(chunk, result.error, fence)
        failed += chunk.length
      }
    } else {
      const row = chunk[0]
      const result = await sendSingle(row.toPhone, row.body, row.sender || null, policy)
      if (result.ok) {
        await callbacks.onAccepted(chunk, [result.providerMessageId], fence, [
          result.text ?? row.body,
        ])
        sent++
      } else if (isSmsQuietHoursFailure(result) && callbacks.onDeferred) {
        await callbacks.onDeferred(chunk, result.error, fence)
        deferred++
        lastDeferredReason = result.error
      } else {
        await callbacks.onRejected(chunk, result.error, fence)
        failed++
      }
    }
    const completed = new Set(chunk.map((row) => row.id))
    remaining = remaining.filter((row) => !completed.has(row.id))
  }

  return { sent, failed, deferred, lastDeferredReason }
}
