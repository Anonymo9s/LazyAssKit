import { withStudioGone } from "@/lib/studio-gone"
import { withStudioMutation } from "@/lib/studio/server"

// استودیوی محتوا حذف شده — همهٔ متدها ۴۱۰
export const GET = withStudioGone()
export const POST = withStudioMutation(async () =>
  Response.json({ error: "استودیوی محتوا حذف شده است" }, { status: 410 }),
)
