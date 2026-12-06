// شناسهٔ توکنِ `baryon` که درخواستِ جاری را فرستاده (دستیارها: ChatGPT، Vishnu Keeper).
// `withAuth` و `/api/mcp` آن را می‌گذارند تا `logAudit` و تأیید پیامک بدانند
// کار را کدام توکن کرده — بدون عوض‌کردنِ امضای ده‌ها محلِ صدا زدن.
import { AsyncLocalStorage } from "node:async_hooks"

type TokenActor = { id: string; name: string }

const store = new AsyncLocalStorage<TokenActor>()

export const runAsToken = <T>(token: TokenActor, fn: () => T): T => store.run(token, fn)

/** `null` یعنی درخواستِ انسانی (کوکی) یا بیرون از هر درخواست */
export const currentApiTokenId = (): string | null => store.getStore()?.id ?? null

/**
 * پیامک و تحلیل کمپین فقط برای توکن ایجنت رسمی (تصمیم مالک ۲۰۲۶-۱۱-۱۶:
 * Vishnu Keeper؛ نام‌های قبلی LazyAss Keeper و GrokBot همچنان پذیرفته می‌شوند).
 * توکنِ ChatGPT و هر `baryon` دیگری همچنان نمی‌فرستد و صف نمی‌کند.
 */
export const SMS_AGENT_TOKEN_NAME = "Vishnu Keeper"
export const SMS_AGENT_TOKEN_NAMES = ["Vishnu Keeper", "LazyAss Keeper", "GrokBot"] as const

export const smsAgentTokenId = (): string | null => {
  const token = store.getStore()
  if (!token?.name) return null
  return (SMS_AGENT_TOKEN_NAMES as readonly string[]).includes(token.name) ? token.id : null
}
