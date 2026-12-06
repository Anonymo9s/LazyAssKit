// Read-only SMS provider connectivity — calls credit/lines (user_info for ssmss).
// Never sends. Does not require SMS_SEND_ENABLED.
import { probeSmsProviderHealth } from "@/lib/sms"
import { jsonError, withAuth } from "@/lib/api-utils"
import { isHumanManager } from "@/lib/session"

export const runtime = "nodejs"

export const GET = withAuth(async (_request, { session }) => {
  if (!isHumanManager(session)) return jsonError(403, "فقط مدیریت")
  const health = await probeSmsProviderHealth()
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management"])
