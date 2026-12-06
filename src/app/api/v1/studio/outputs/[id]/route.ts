import { withStudioGone } from "@/lib/studio-gone"
import { withStudioMutation } from "@/lib/studio/server"

export const GET = withStudioGone()
export const PUT = withStudioMutation(async () =>
  Response.json({ error: "استودیوی محتوا حذف شده است" }, { status: 410 }),
)
export const DELETE = withStudioMutation(async () =>
  Response.json({ error: "استودیوی محتوا حذف شده است" }, { status: 410 }),
)
