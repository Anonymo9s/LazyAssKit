import { and, eq, gt, lt, ne } from "drizzle-orm"
import { schema, withTenant } from "@/db"
import { decryptRelay, contextFor, nonSensitiveText, RelayError, relayConfig, relayEnabled, telegramApiBase } from "./telegram-relay"
import { sendSigned, type CallbackTransport } from "./mcp-events"
import { activePairing, assertRelayToken, claimRelayDelivery, type Delivery } from "./telegram-relay-store"

const D = schema.telegramDeliveries, S = schema.mcpEventSubscriptions, M = schema.telegramMessages
export type SendResult = { status: "delivered" | "pending" | "failed" | "ambiguous"; reason: string; retryMs?: number }
export function eventResult(status: number, attempts: number): SendResult {
  if (status >= 200 && status < 300) return { status: "delivered", reason: "acknowledged" }
  if ((status === 0 || status === 429 || status >= 500) && attempts < 8) return { status: "pending", reason: "transient_callback", retryMs: Math.min(3_600_000, 5000 * 2 ** (attempts - 1)) }
  return { status: "failed", reason: status === 410 ? "callback_gone" : status === 413 ? "payload_rejected" : "callback_rejected" }
}
export async function sendTelegramText(chatId: string, sourceId: string, text: string, fetcher: typeof fetch = fetch): Promise<SendResult> {
  if (!nonSensitiveText(text)) throw new RelayError("sensitive_content_blocked", 403)
  return postTelegram({ chat_id: chatId, text,
    reply_parameters: { message_id: Number(sourceId), allow_sending_without_reply: false },
    link_preview_options: { is_disabled: true }, protect_content: true }, fetcher)
}
/** گروهِ گزارشِ مالک — تنها مقصدی که فیلترِ محتوا ندارد (تصمیم مالک ۲۰۲۶-۱۰-۰۵) */
export async function sendTelegramReport(chatId: string, text: string, fetcher: typeof fetch = fetch): Promise<SendResult> {
  return postTelegram({ chat_id: chatId, text, link_preview_options: { is_disabled: true }, protect_content: true }, fetcher)
}
async function postTelegram(body: Record<string, unknown>, fetcher: typeof fetch): Promise<SendResult> {
  // پیکربندیِ خراب باید خطای پیکربندی بدهد، نه «مبهم»
  const config = relayConfig(), base = telegramApiBase()
  try {
    const response = await fetcher(`${base}/bot${config.botToken}/sendMessage`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    // Telegram has no sendMessage idempotency key. A timeout/5xx/invalid reply
    // may occur AFTER delivery: record ambiguity, never automatically resend.
    const result = await response.json().catch(() => null) as { ok?: boolean; error_code?: number; parameters?: { retry_after?: number } } | null
    if (response.ok && result?.ok === true) return { status: "delivered", reason: "telegram_acknowledged" }
    if (response.status === 429 || result?.ok === false && result.error_code === 429) {
      const retry = Number(result?.parameters?.retry_after)
      return { status: "pending", reason: "telegram_rate_limited", retryMs: Math.max(1000, Math.min(3_600_000, (Number.isFinite(retry) ? retry : 60) * 1000)) }
    }
    if (result?.ok === false && result.error_code && result.error_code >= 400 && result.error_code < 500) return { status: "failed", reason: "telegram_rejected" }
    return { status: "ambiguous", reason: "telegram_uncertain" }
  } catch { return { status: "ambiguous", reason: "telegram_uncertain" } }
}
export async function deliverClaimed(delivery: Delivery, callback?: CallbackTransport, telegramFetch?: typeof fetch) {
  return withTenant(delivery.tenantId, async (tx) => {
    const [current] = await tx.select().from(D).where(and(eq(D.id, delivery.id), eq(D.status, "sending"),
      eq(D.attempts, delivery.attempts), gt(D.leaseUntil, new Date()))).limit(1).for("update")
    if (!current) return
    const p = { tid: delivery.tenantId, tokenId: delivery.tokenId }
    let outcome: SendResult | { status: "cancelled"; reason: string }
    try {
      await assertRelayToken(tx, p)
      const pairing = await activePairing(tx, p, delivery.pairingId)
      const [message] = await tx.select().from(M).where(and(eq(M.id, delivery.messageId), eq(M.tokenId, p.tokenId),
        eq(M.pairingId, pairing.id), gt(M.expiresAt, new Date()))).limit(1).for("share")
      if (!message) throw new RelayError("message_expired")
      const payload = decryptRelay(delivery.payloadCipher, contextFor(p, `delivery:${delivery.id}`))
      if (delivery.kind === "event") {
        const [subscription] = await tx.select().from(S).where(and(eq(S.id, delivery.subscriptionId!),
          eq(S.tokenId, p.tokenId), eq(S.pairingId, pairing.id), eq(S.active, true), gt(S.expiresAt, new Date()))).limit(1).for("update")
        if (!subscription) throw new RelayError("subscription_inactive")
        const secret = decryptRelay(subscription.secretCipher, contextFor(p, `subscription:${subscription.id}`))
        const oldSecret = subscription.previousSecretCipher && subscription.rotationUntil && subscription.rotationUntil.getTime() > Date.now()
          ? decryptRelay(subscription.previousSecretCipher, contextFor(p, `subscription:${subscription.id}`)) : undefined
        const event = JSON.parse(payload) as { eventId: string }
        const response = await sendSigned({ id: subscription.id, url: subscription.callbackUrl, secret, oldSecret }, event.eventId, payload, callback)
          .catch(() => ({ status: 0, body: "" }))
        outcome = eventResult(response.status, delivery.attempts)
        if (response.status === 410) await tx.update(S).set({ active: false }).where(eq(S.id, subscription.id))
      } else {
        const text = (JSON.parse(payload) as { text: string }).text
        outcome = await sendTelegramText(pairing.chatId, message.sourceId, text, telegramFetch)
        if (outcome.status === "pending" && delivery.attempts >= 8) outcome = { status: "failed", reason: "telegram_retry_exhausted" }
      }
    } catch (e) {
      // Only categorized errors are stored. Never persist error text, Telegram
      // text, callback URLs, authorization headers, or token-bearing URLs.
      outcome = { status: "cancelled", reason: e instanceof RelayError ? e.reason : "relay_state_invalid" }
    }
    const retryMs = "retryMs" in outcome ? outcome.retryMs ?? 0 : 0
    await tx.update(D).set({ status: outcome.status, lastReason: outcome.reason, leaseUntil: null,
      nextAttemptAt: new Date(Date.now() + retryMs), updatedAt: new Date() }).where(eq(D.id, delivery.id))
  })
}
export async function dispatchRelayTick() {
  if (!relayEnabled()) return
  const { tenantId } = relayConfig()
  for (let i = 0; i < 10 && relayEnabled(); i++) {
    const delivery = await claimRelayDelivery(tenantId)
    if (!delivery) break
    await deliverClaimed(delivery)
  }
  // Keep dedupe/receipt metadata, but destroy message bodies after 24 hours.
  await withTenant(tenantId, async (tx) => {
    await tx.update(M).set({ textCipher: "expired" }).where(and(lt(M.expiresAt, new Date()), ne(M.textCipher, "expired")))
    // All queue payloads expire after the same retention window; metadata stays
    // available for manual reconciliation of an ambiguous Telegram receipt.
    await tx.update(D).set({ payloadCipher: "expired" }).where(and(lt(D.createdAt, new Date(Date.now() - 86_400_000)), ne(D.payloadCipher, "expired")))
  })
}
let started = false
export function startTelegramRelay() {
  if (started || !relayEnabled() || process.env.NEXT_PHASE === "phase-production-build") return
  relayConfig() // invalid enabled configuration fails closed before any network
  started = true
  let running = false
  const tick = async () => {
    if (running || !relayEnabled()) return
    running = true
    try { await dispatchRelayTick() }
    catch { console.warn(JSON.stringify({ event: "telegram_relay_tick_failed" })) }
    finally { running = false }
  }
  // Starting a worker never registers, replaces, deletes or inspects a webhook.
  setInterval(() => { void tick() }, 5000).unref()
}
