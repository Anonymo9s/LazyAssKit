// کنسول Anthropic حذف شد (تصمیم مالک ۲۰۲۶-۱۱-۱۶): دستیار = xAI Grok Bot بیرونی.
import { jsonError, withAuth } from "@/lib/api-utils"

export const POST = withAuth(async () => {
  return jsonError(
    410,
    "کنسول فرمان داخل کلینیک حذف شده است. از Grok Bot با MCP و توکن Vishnu Keeper استفاده کنید.",
    "baryon_chat_removed",
  )
}, ["management"])
