// تأییدِ نوشتنِ `vishnu_write`. توکنِ `baryon` نشستِ مدیر است ولی `uid` ندارد،
// پس خودش این مهر را نمی‌سازد. مهر را فقط مدیرِ انسانی صادر می‌کند و به همان
// method و path و بدنه بسته است. `confirm:true` از طرف مدل کافی نیست.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { schema, withTenant } from "@/db"
import { logAudit } from "@/lib/audit"

export const MCP_WRITE_CONFIRM_TTL_SECONDS = 5 * 60
const TOKEN_PURPOSE = "vishnu.mcp-write.confirmation.v1"

const payloadSchema = z
  .object({
    tid: z.uuid(),
    uid: z.uuid(),
    jti: z.uuid(),
    method: z.enum(["POST", "PATCH", "PUT", "DELETE"]),
    path: z.string().min(1).max(300),
    bodySha256: z.string().regex(/^[a-f0-9]{64}$/),
    exp: z.number().int().positive(),
  })
  .strict()

export type McpWriteConfirmationPayload = z.infer<typeof payloadSchema>

type IssueInput = Omit<McpWriteConfirmationPayload, "exp" | "jti" | "bodySha256"> & { body: unknown }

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

/** ترتیب کلیدها در تأیید اثری ندارد. `undefined` بدنهٔ DELETE است، نه `{}`. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return ""
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`
}

export function mcpWriteBodyDigest(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex")
}

export function normalizeMcpWriteBody(
  method: string,
  body: unknown,
): { ok: true; body: unknown } | { ok: false; error: string } {
  if (method === "DELETE") {
    if (body !== undefined && body !== null) return { ok: false, error: "DELETE بدنه ندارد" }
    return { ok: true, body: undefined }
  }
  if (body === undefined || body === null) return { ok: true, body: {} }
  if (typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "body باید شیء JSON باشد" }
  return { ok: true, body }
}

export function issueMcpWriteConfirmation(
  input: IssueInput,
  nowMs = Date.now(),
): { confirmationToken: string; expiresAt: string; payload: McpWriteConfirmationPayload } {
  const payload = payloadSchema.parse({
    tid: input.tid,
    uid: input.uid,
    jti: randomUUID(),
    method: input.method,
    path: input.path,
    bodySha256: mcpWriteBodyDigest(input.body),
    exp: Math.floor(nowMs / 1000) + MCP_WRITE_CONFIRM_TTL_SECONDS,
  })
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const signature = signBody(body).toString("base64url")
  return {
    confirmationToken: `${body}.${signature}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  }
}

export type McpWriteConfirmationVerification =
  | { ok: true; payload: McpWriteConfirmationPayload }
  | { ok: false; reason: "invalid" | "expired" }

export function verifyMcpWriteConfirmation(
  token: string | undefined,
  nowMs = Date.now(),
): McpWriteConfirmationVerification {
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

export function confirmationMatchesWrite(
  payload: McpWriteConfirmationPayload,
  expected: { tid: string; method: string; path: string; body: unknown },
): boolean {
  return (
    payload.tid === expected.tid &&
    payload.method === expected.method &&
    payload.path === expected.path &&
    payload.bodySha256 === mcpWriteBodyDigest(expected.body)
  )
}

/** یک‌بارمصرف. ردیفِ حسابرسی قبل از نوشتن می‌نشیند تا تکرارِ همان `jti` رد شود. */
export async function consumeMcpWriteGrant(tid: string, grant: McpWriteConfirmationPayload): Promise<boolean> {
  return withTenant(tid, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tid}:mcp-write:${grant.jti}`}))`)
    const [existing] = await tx
      .select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entity, "mcp_write"),
          eq(schema.auditLogs.action, "confirm"),
          sql`${schema.auditLogs.diff}->>'jti' = ${grant.jti}`,
        ),
      )
      .limit(1)
    if (existing) return false
    await logAudit(tx, { tid, uid: null }, {
      action: "confirm",
      entity: "mcp_write",
      diff: {
        jti: grant.jti,
        method: grant.method,
        path: grant.path,
        confirmedBy: grant.uid,
      },
    })
    return true
  })
}
