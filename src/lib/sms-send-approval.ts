// مهرِ ارسال پیامک برای توکن `baryon` / Vishnu Keeper.
// مثل `vishnu_write`: توکن خودش مهر نمی‌زند؛ فقط مدیر انسانی با `uid`
// صادر می‌کند، پنج دقیقه اعتبار دارد، یک‌بارمصرف است و به همان
// `confirmationToken` پیش‌نمایش بسته است. `confirm:true` تأیید نیست.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { logAudit } from "@/lib/audit"

export const SMS_SEND_APPROVAL_TTL_SECONDS = 5 * 60
const TOKEN_PURPOSE = "vishnu.sms-send.human-approval.v1"

const payloadSchema = z
  .object({
    tid: z.uuid(),
    uid: z.uuid(),
    jti: z.uuid(),
    confirmationSha256: z.string().regex(/^[a-f0-9]{64}$/),
    exp: z.number().int().positive(),
  })
  .strict()

export type SmsSendApprovalPayload = z.infer<typeof payloadSchema>

function confirmationSecret(): string {
  const secret = process.env.SESSION_SECRET
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET تنظیم نشده یا کوتاه‌تر از ۳۲ کاراکتر است")
  }
  return secret
}

function signBody(body: string): Buffer {
  return createHmac("sha256", confirmationSecret()).update(TOKEN_PURPOSE).update("\0").update(body).digest()
}

export function smsConfirmationDigest(confirmationToken: string): string {
  return createHash("sha256").update(confirmationToken).digest("hex")
}

export function issueSmsSendApproval(
  input: { tid: string; uid: string; confirmationToken: string },
  nowMs = Date.now(),
): { confirmationToken: string; expiresAt: string; payload: SmsSendApprovalPayload } {
  const payload = payloadSchema.parse({
    tid: input.tid,
    uid: input.uid,
    jti: randomUUID(),
    confirmationSha256: smsConfirmationDigest(input.confirmationToken),
    exp: Math.floor(nowMs / 1000) + SMS_SEND_APPROVAL_TTL_SECONDS,
  })
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const signature = signBody(body).toString("base64url")
  return {
    confirmationToken: `${body}.${signature}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  }
}

export type SmsSendApprovalVerification =
  | { ok: true; payload: SmsSendApprovalPayload }
  | { ok: false; reason: "invalid" | "expired" }

export function verifySmsSendApproval(
  token: string | undefined,
  nowMs = Date.now(),
): SmsSendApprovalVerification {
  const parts = token?.split(".") ?? []
  if (parts.length !== 2) return { ok: false, reason: "invalid" }
  const [body, signature] = parts
  if (!body || !signature) return { ok: false, reason: "invalid" }

  const expected = Buffer.from(signBody(body).toString("base64url"), "utf8")
  const given = Buffer.from(signature, "utf8")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "invalid" }
  }

  try {
    if (Buffer.from(body, "base64url").toString("base64url") !== body) return { ok: false, reason: "invalid" }
    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")))
    if (!parsed.success) return { ok: false, reason: "invalid" }
    if (parsed.data.exp <= Math.floor(nowMs / 1000)) return { ok: false, reason: "expired" }
    return { ok: true, payload: parsed.data }
  } catch {
    return { ok: false, reason: "invalid" }
  }
}

export function approvalMatchesSmsConfirmation(
  payload: SmsSendApprovalPayload,
  expected: { tid: string; confirmationToken: string },
): boolean {
  return (
    payload.tid === expected.tid &&
    payload.confirmationSha256 === smsConfirmationDigest(expected.confirmationToken)
  )
}

/** یک‌بارمصرف. ردیف حسابرسی قبل از ارسال می‌نشیند تا تکرار همان `jti` رد شود. */
export async function consumeSmsSendApproval(
  tid: string,
  grant: SmsSendApprovalPayload,
): Promise<boolean> {
  return withTenant(tid, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tid}:sms-send:${grant.jti}`}))`)
    const [existing] = await tx
      .select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entity, "sms_send"),
          eq(schema.auditLogs.action, "confirm"),
          sql`${schema.auditLogs.diff}->>'jti' = ${grant.jti}`,
        ),
      )
      .limit(1)
    if (existing) return false
    await logAudit(
      tx,
      { tid, uid: null },
      {
        action: "confirm",
        entity: "sms_send",
        diff: {
          jti: grant.jti,
          confirmationSha256: grant.confirmationSha256,
          confirmedBy: grant.uid,
        },
      },
    )
    return true
  })
}
