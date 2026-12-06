import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MemoryRelayDb } from "./__test__/relay-db"
import type { Tx } from "@/db"
import type { SessionPayload } from "./session"
const state = vi.hoisted(() => ({ db: null as MemoryRelayDb | null }))
vi.mock("@/db", async () => ({ schema: await import("@/db/schema"),
  withTenant: (tenant: string, fn: (tx: Tx) => Promise<unknown>) => state.db!.transaction(tenant, (tx) => fn(tx as unknown as Tx)) }))
vi.mock("./audit", () => ({ logAudit: vi.fn(async () => undefined) }))
import { claimRelayDelivery, confirmPairing, createPairing, ingestTelegram, queueTelegramReply, readTelegram, relayEventDefinitions, revokePairings, subscribeRelay, unsubscribeRelay } from "./telegram-relay-store"
import { deliverClaimed } from "./telegram-relay-dispatcher"
import { contextFor, decryptRelay } from "./telegram-relay"

const T = "11111111-1111-4111-8111-111111111111", TOKEN = "22222222-2222-4222-8222-222222222222", OWNER = "33333333-3333-4333-8333-333333333333"
const OTHER = "44444444-4444-4444-8444-444444444444", SECOND_TOKEN = "55555555-5555-4555-8555-555555555555"
const p = { tid: T, tokenId: TOKEN }, owner: SessionPayload = { tid: T, uid: OWNER, role: "management", lineId: null, owner: true, exp: 2_000_000_000 }
const SECRET = "whsec_" + Buffer.alloc(32, 7).toString("base64")
const verification = vi.fn(async (_url: string, _headers: Record<string, string>, body: string) => ({ status: 200, body: JSON.stringify({ challenge: JSON.parse(body).challenge }) }))
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-02T12:00:00Z"))
  vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1"); vi.stubEnv("TELEGRAM_RELAY_TENANT_ID", T)
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:" + "a".repeat(40)); vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "b".repeat(40))
  vi.stubEnv("TELEGRAM_RELAY_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64")); vi.stubEnv("MCP_EVENTS_CALLBACK_HOSTS", "receiver.example")
  state.db = new MemoryRelayDb()
  state.db.table("api_tokens").push({ id: TOKEN, tenantId: T, scope: "baryon", name: "ChatGPT MCP", active: true },
    { id: SECOND_TOKEN, tenantId: T, scope: "baryon", name: "ChatGPT MCP", active: true }, { id: OTHER, tenantId: OTHER, scope: "baryon", name: "ChatGPT MCP", active: true })
  state.db.table("users").push({ id: OWNER, tenantId: T, active: true, isOwner: true, role: "management" })
  verification.mockClear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
async function paired() {
  const created = await createPairing(owner, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })
  const confirmed = await confirmPairing(p, { challenge: created.challenge })
  return { ...created, ...confirmed }
}
const update = (id = 1, sender = 1234) => ({ update_id: id, message: { message_id: 9 + id, date: Math.floor(Date.now() / 1000),
  from: { id: sender, is_bot: false }, chat: { id: sender, type: "private" }, text: "hello, suggest a fun idea" } })
const subscribe = (pairingId: string, secret = SECRET, ttlMs?: number) => ({ name: "telegram.message.created", arguments: { pairing_id: pairingId },
  delivery: { mode: "webhook", url: "https://receiver.example/callback", secret }, cursor: null, ...(ttlMs ? { ttlMs } : {}) })

describe("durable application lifecycle (mock database and network)", () => {
  it("requires a human-approved pairing before discovery, with a one-use token-bound challenge", async () => {
    expect(await relayEventDefinitions(p)).toEqual([])
    await expect(createPairing({ ...owner, uid: null, owner: false }, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })).rejects.toThrow("human_owner_required")
    const created = await createPairing(owner, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })
    await expect(confirmPairing({ tid: T, tokenId: SECOND_TOKEN }, { challenge: created.challenge })).rejects.toThrow("invalid_or_used")
    expect((await confirmPairing(p, { challenge: created.challenge })).pairingId).toBe(created.pairingId)
    await expect(confirmPairing(p, { challenge: created.challenge })).rejects.toThrow("invalid_or_used")
    expect((await relayEventDefinitions(p))[0].delivery).toEqual(["webhook"])
  })
  it("expires challenges and rejects a deactivated human approver", async () => {
    const created = await createPairing(owner, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })
    vi.advanceTimersByTime(300_001)
    await expect(confirmPairing(p, { challenge: created.challenge })).rejects.toThrow("invalid_or_used")
    const second = await createPairing(owner, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })
    state.db!.table("users")[0].active = false
    await expect(confirmPairing(p, { challenge: second.challenge })).rejects.toThrow("relay_access_revoked")
  })
  it("subscribes, challenges once, refreshes the same identity, rotates and unsubscribes", async () => {
    const { pairingId } = await paired(), request = subscribe(pairingId)
    const initial = await subscribeRelay(p, request, verification)
    expect(verification).toHaveBeenCalledTimes(1)
    expect(await subscribeRelay(p, request, verification)).toEqual(initial)
    expect(verification).toHaveBeenCalledTimes(1)
    const newSecret = "whsec_" + Buffer.alloc(32, 8).toString("base64")
    expect((await subscribeRelay(p, subscribe(pairingId, newSecret), verification)).id).toBe(initial.id)
    expect(verification).toHaveBeenCalledTimes(2)
    const row = state.db!.table("mcp_event_subscriptions")[0]
    expect(decryptRelay(String(row.secretCipher), contextFor(p, `subscription:${initial.id}`))).toBe(newSecret)
    expect(row.previousSecretCipher).toBeTruthy()
    expect(row.secretCipher).not.toContain("whsec_")
    const { secret: _unused, ...delivery } = request.delivery
    void _unused
    expect(await unsubscribeRelay(p, { name: request.name, arguments: request.arguments, delivery })).toEqual({})
    expect(state.db!.table("mcp_event_subscriptions")[0].active).toBe(false)
  })
  it("never persists a failed callback challenge and rejects cross-token subscriptions", async () => {
    const { pairingId } = await paired()
    await expect(subscribeRelay(p, subscribe(pairingId), async () => ({ status: 200, body: "{}" }))).rejects.toThrow("challenge_failed")
    expect(state.db!.table("mcp_event_subscriptions")).toHaveLength(0)
    await expect(subscribeRelay({ tid: T, tokenId: SECOND_TOKEN }, subscribe(pairingId), verification)).rejects.toThrow("pairing_unavailable")
    await expect(subscribeRelay({ tid: OTHER, tokenId: OTHER }, subscribe(pairingId), verification)).rejects.toThrow("relay_unavailable")
  })
  it("deduplicates webhook updates and delivers thin signed events; replies have no caller-selected destination", async () => {
    const { pairingId } = await paired(); await subscribeRelay(p, subscribe(pairingId), verification)
    expect(await ingestTelegram(update(1, 9999))).toEqual({ accepted: false })
    await ingestTelegram(update()); await ingestTelegram(update())
    expect(state.db!.table("telegram_messages")).toHaveLength(1); expect(state.db!.table("telegram_deliveries")).toHaveLength(1)
    const event = await claimRelayDelivery(T)
    const callback = vi.fn(async (_url: string, _headers: Record<string, string>, body: string) => {
      const payload = JSON.parse(body)
      expect(Object.keys(payload.data).sort()).toEqual(["message_id", "pairing_id"])
      expect(body).not.toContain("hello"); expect(body).not.toContain("1234")
      return { status: 204, body: "" }
    })
    await deliverClaimed(event!, callback)
    const messageId = String(state.db!.table("telegram_messages")[0].id)
    expect((await readTelegram(p, { messageId })).text).toContain("hello")
    const reply = await queueTelegramReply(p, { messageId, text: "Try a short walk", idempotencyKey: "fixture-key" })
    expect(await queueTelegramReply(p, { messageId, text: "Try a short walk", idempotencyKey: "fixture-key" })).toEqual(reply)
    await expect(queueTelegramReply(p, { messageId, text: "different", idempotencyKey: "fixture-key" })).rejects.toThrow("reply_idempotency_conflict")
    const delivery = await claimRelayDelivery(T), telegram = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const payload = JSON.parse(String(options!.body)); expect(payload.chat_id).toBe("1234"); expect(payload.reply_parameters.message_id).toBe(10)
      return new Response('{"ok":true}', { status: 200 })
    })
    await deliverClaimed(delivery!, callback, telegram)
    expect(telegram).toHaveBeenCalledTimes(1)
    expect(state.db!.table("telegram_deliveries").filter((r) => r.status === "delivered")).toHaveLength(2)
    await expect(readTelegram({ tid: T, tokenId: SECOND_TOKEN }, { messageId })).rejects.toThrow("message_unavailable")
  })
  it("survives worker restart without retrying an ambiguous Telegram send", async () => {
    await paired(); await ingestTelegram(update())
    const messageId = String(state.db!.table("telegram_messages")[0].id)
    await queueTelegramReply(p, { messageId, text: "hello", idempotencyKey: "fixture-key" })
    const claimed = await claimRelayDelivery(T); expect(claimed?.status).toBe("sending")
    vi.advanceTimersByTime(31_000)
    expect(await claimRelayDelivery(T)).toBeUndefined()
    expect(state.db!.table("telegram_deliveries")[0].status).toBe("ambiguous")
    const telegram = vi.fn(async () => new Response('{"ok":true}'))
    await deliverClaimed(claimed!, undefined, telegram); expect(telegram).not.toHaveBeenCalled()
  })
  it("checks token revocation before delivery and blocks stale or re-paired state", async () => {
    const { pairingId } = await paired(); await subscribeRelay(p, subscribe(pairingId), verification); await ingestTelegram(update())
    const delivery = await claimRelayDelivery(T), callback = vi.fn(async () => ({ status: 204, body: "" }))
    state.db!.table("api_tokens")[0].active = false
    await deliverClaimed(delivery!, callback); expect(callback).not.toHaveBeenCalled()
    expect(state.db!.table("telegram_deliveries")[0].status).toBe("cancelled")
    state.db!.table("api_tokens")[0].active = true
    await revokePairings(owner)
    await expect(readTelegram(p, { messageId: String(state.db!.table("telegram_messages")[0].id) })).rejects.toThrow("pairing_unavailable")
  })
  it("does not deliver after subscription expiry", async () => {
    const { pairingId } = await paired(); await subscribeRelay(p, subscribe(pairingId, SECRET, 1000), verification); await ingestTelegram(update())
    const delivery = await claimRelayDelivery(T), callback = vi.fn(async () => ({ status: 204, body: "" }))
    vi.advanceTimersByTime(1001); await deliverClaimed(delivery!, callback)
    expect(callback).not.toHaveBeenCalled(); expect(state.db!.table("telegram_deliveries")[0].status).toBe("cancelled")
  })
})
