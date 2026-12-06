// صدورِ مهرِ انسانی برای ارسال پیامک با توکن `baryon` / Vishnu Keeper.
// فقط مدیر انسانی (`uid` غیرخالی). توکن `baryon` نقش `management` دارد ولی
// این‌جا `403` می‌گیرد، پس نمی‌تواند ارسالِ خودش را تأیید کند.
import { NextResponse } from "next/server"
import { z } from "zod"

import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isHumanManager } from "@/lib/session"
import { verifySmsConfirmation } from "@/lib/sms-dispatch"
import { issueSmsSendApproval } from "@/lib/sms-send-approval"

const bodySchema = z
  .object({
    confirmationToken: z.string().min(1).max(32_768),
  })
  .strict()

export const POST = withAuth(async (request, { session }) => {
  if (!isHumanManager(session)) return jsonError(403, "تأیید ارسال پیامک فقط با حساب مدیر انجام می‌شود")

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  const verified = verifySmsConfirmation(parsed.data.confirmationToken)
  if (!verified.ok) {
    return jsonError(
      verified.reason === "expired" ? 409 : 400,
      verified.reason === "expired"
        ? "پیش‌نمایش منقضی شده است؛ دوباره آن را آماده کنید"
        : "توکن پیش‌نمایش نامعتبر است",
    )
  }
  if (verified.payload.tenantId !== session.tid) {
    return jsonError(403, "این پیش‌نمایش متعلق به مستأجر فعلی نیست")
  }

  const issued = issueSmsSendApproval({
    tid: session.tid,
    uid: session.uid!,
    confirmationToken: parsed.data.confirmationToken,
  })
  await withTenant(session.tid, (tx) =>
    logAudit(tx, session, {
      action: "issue",
      entity: "sms_send_confirmation",
      diff: {
        scope: verified.payload.scope,
        campaignId: verified.payload.campaignId,
        mode: verified.payload.mode,
        count: verified.payload.ids.length,
      },
    }),
  )
  return NextResponse.json({
    confirmationToken: issued.confirmationToken,
    expiresAt: issued.expiresAt,
  })
}, ["management"])
