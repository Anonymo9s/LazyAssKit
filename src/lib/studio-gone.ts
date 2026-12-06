import { withAuth } from "@/lib/api-utils"
import type { UserRole } from "@/lib/session"
import { STUDIO_ROLES } from "@/lib/studio/server"

/** پاسخ یکسان برای مسیرهای خواندن استودیوی حذف‌شده */
export function withStudioGone(roles: UserRole[] = STUDIO_ROLES) {
  return withAuth(async () => {
    return Response.json({ error: "استودیوی محتوا حذف شده است" }, { status: 410 })
  }, roles)
}
