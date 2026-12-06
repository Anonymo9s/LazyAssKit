// صدورِ تأییدِ `vishnu_write`. فقط مدیرِ انسانی (`uid` غیرخالی). توکنِ `baryon`
// نقش `management` دارد ولی این‌جا `403` می‌گیرد، پس نمی‌تواند نوشتنِ خودش را
// تأیید کند.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { checkMcpPath } from "@/lib/mcp"
import { issueMcpWriteConfirmation, normalizeMcpWriteBody } from "@/lib/mcp-write-confirm"
import { isHumanManager } from "@/lib/session"

const bodySchema = z
  .object({
    method: z.enum(["POST", "PATCH", "PUT", "DELETE"]),
    path: z.string().min(1).max(300),
    body: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

export const POST = withAuth(async (request, { session }) => {
  if (!isHumanManager(session)) return jsonError(403, "تأیید نوشتن فقط با حساب مدیر انجام می‌شود")
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  const checked = checkMcpPath(parsed.data.path, true)
  if (!checked.ok) return jsonError(400, checked.error)
  const normalized = normalizeMcpWriteBody(parsed.data.method, parsed.data.body)
  if (!normalized.ok) return jsonError(400, normalized.error)

  const issued = issueMcpWriteConfirmation({
    tid: session.tid,
    uid: session.uid!,
    method: parsed.data.method,
    path: checked.path,
    body: normalized.body,
  })
  await withTenant(session.tid, (tx) =>
    logAudit(tx, session, {
      action: "issue",
      entity: "mcp_write_confirmation",
      diff: { method: parsed.data.method, path: checked.path },
    }),
  )
  return NextResponse.json({
    confirmationToken: issued.confirmationToken,
    expiresAt: issued.expiresAt,
  })
}, ["management"])
