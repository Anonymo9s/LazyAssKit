import { createKavenegarProvider } from "./kavenegar"
import { createSsmssProvider } from "./ssmss"
import type { SmsProvider, SmsProviderId } from "./types"

function disabledProvider(): SmsProvider {
  return {
    id: "disabled",
    configured: () => false,
    async send() {
      return { ok: false, error: "سرویس پیامک پیکربندی نشده است" }
    },
    async fetchLines() {
      return null
    },
    async fetchCredit() {
      return null
    },
  }
}

/**
 * Build the active SMS provider from env. Unknown / missing provider ⇒ disabled
 * (not configured). `SMS_PROVIDER=disabled` is explicit for CI.
 * `smsir` is intentionally refused (retired) — never falls through to api.sms.ir.
 */
export function createSmsProvider(env: NodeJS.ProcessEnv = process.env): SmsProvider {
  const id = (env.SMS_PROVIDER ?? "") as SmsProviderId | string
  const apiKey = env.SMS_API_KEY ?? ""
  const sender = env.SMS_SENDER ?? ""

  if (!apiKey) return disabledProvider()

  switch (id) {
    case "kavenegar":
      return createKavenegarProvider({ apiKey, sender: sender || null })
    case "ssmss":
      if (!sender) return disabledProvider()
      return createSsmssProvider({
        apiKey,
        sender,
        dargah: env.SSMSS_DARGAH ?? null,
      })
    case "disabled":
    default:
      // includes retired `smsir` and typos like `sms.ir`
      return disabledProvider()
  }
}

/** Current process-env provider (fresh each call — tests mutate env). */
export function getSmsProvider(): SmsProvider {
  return createSmsProvider(process.env)
}
