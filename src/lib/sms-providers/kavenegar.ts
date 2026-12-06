import type { BulkResult, InboundMessage, SmsProvider, SmsSendResult } from "./types"

/**
 * Kavenegar REST adapter. `sender` is optional — some keys reject an explicit
 * line and must use the account default.
 */
export function createKavenegarProvider(env: {
  apiKey: string
  sender?: string | null
}): SmsProvider {
  const { apiKey, sender: defaultSender } = env

  return {
    id: "kavenegar",
    configured: () => Boolean(apiKey),

    async send(to, body, line): Promise<SmsSendResult> {
      const sender = line || defaultSender
      try {
        const params = new URLSearchParams({ receptor: to, message: body })
        if (sender) params.set("sender", sender)
        const url = `https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/sms/send.json?${params}`
        const r = await fetch(url, { signal: AbortSignal.timeout(15_000) })
        const data = (await r.json().catch(() => null)) as {
          return?: { status?: number; message?: string }
          entries?: { messageid?: number }[]
        } | null
        if (data?.return?.status === 200) {
          return { ok: true, providerMessageId: String(data.entries?.[0]?.messageid ?? "") || null }
        }
        return { ok: false, error: data?.return?.message ?? `HTTP ${r.status}` }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "خطای شبکه" }
      }
    },

    async sendBulk(): Promise<BulkResult> {
      return { ok: false, error: "ارسال انبوه فقط روی ssmss" }
    },

    async fetchLines(): Promise<string[] | null> {
      return null
    },

    async fetchCredit(): Promise<number | null> {
      return null
    },

    async fetchInbound(): Promise<InboundMessage[] | null> {
      return null
    },
  }
}
