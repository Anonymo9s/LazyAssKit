import { createHmac } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { boundedJson, constantEqual, contextFor, decryptRelay, encryptRelay, nonSensitiveText, parseGroupLink, parsePrivateText, relayConfig, replyInput, reportInput, telegramApiBase } from "./telegram-relay"
import { callbackUrl, publicAddress, resolveCallback, sendSigned, signWebhook, signingKey, subscriptionExpiry, subscriptionId, verifyCallback } from "./mcp-events"
import { eventResult, sendTelegramText } from "./telegram-relay-dispatcher"

const TENANT = "11111111-1111-4111-8111-111111111111", TOKEN = "22222222-2222-4222-8222-222222222222"
const SECRET = "whsec_" + Buffer.alloc(32, 7).toString("base64")
beforeEach(() => {
  vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1"); vi.stubEnv("TELEGRAM_RELAY_TENANT_ID", TENANT)
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:" + "a".repeat(40)); vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "b".repeat(40))
  vi.stubEnv("TELEGRAM_RELAY_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"))
})
afterEach(() => vi.unstubAllEnvs())
describe("relay input and confidentiality", () => {
  it("is disabled by default and fails closed on incomplete configuration", () => {
    vi.stubEnv("TELEGRAM_RELAY_ENABLED", ""); expect(() => relayConfig()).toThrow("relay_disabled")
    vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1"); vi.stubEnv("TELEGRAM_RELAY_ENCRYPTION_KEY", "short")
    expect(() => relayConfig()).toThrow("relay_not_configured")
  })
  it("authenticates ciphertext and binds it to tenant, token and purpose", () => {
    const context = contextFor({ tid: TENANT, tokenId: TOKEN }, "message:fixture")
    const cipher = encryptRelay("hello", context)
    expect(cipher).not.toContain("hello"); expect(decryptRelay(cipher, context)).toBe("hello")
    expect(() => decryptRelay(cipher, context + "other-token")).toThrow()
    const parts = cipher.split("."); parts[2] = Buffer.alloc(16).toString("base64url")
    expect(() => decryptRelay(parts.join("."), context)).toThrow()
    expect(constantEqual("code", "code")).toBe(true); expect(constantEqual("code", "different")).toBe(false)
  })
  it("rejects groups, bots, attachments and stale messages; owner text is not content-filtered", () => {
    const now = Date.now(), date = Math.floor(now / 1000)
    const update = { update_id: 1, message: { message_id: 9, date, from: { id: 1234, is_bot: false }, chat: { id: 1234, type: "private" }, text: "سلام، یک ایده برای امروز بده" } }
    expect(parsePrivateText(update, now)?.senderId).toBe("1234")
    for (const message of [ { ...update.message, chat: { id: -7, type: "group" } },
      { ...update.message, from: { id: 1234, is_bot: true } }, { ...update.message, photo: [] },
      { ...update.message, date: date - 301 }, { ...update.message, text: "badcontrol" } ]) {
      expect(parsePrivateText({ ...update, message }, now)).toBeNull()
    }
    // گفت‌وگوی خصوصی فقط مالک است (۲۰۲۶-۱۰-۰۵): پرسشِ او دربارهٔ بیمار رد نمی‌شود
    expect(parsePrivateText({ ...update, message: { ...update.message, text: "نوبت‌های فردای بیمار کد ۱۲" } }, now)).not.toBeNull()
    expect(parsePrivateText({ update_id: 1, edited_message: update.message }, now)).toBeNull()
    expect(nonSensitiveText("پیام پرونده بیمار" )).toBe(false)
    expect(nonSensitiveText("example@example.com")).toBe(false)
  })
  it("accepts /link only from a fresh human message in a group", () => {
    const now = Date.now(), date = Math.floor(now / 1000)
    const link = { update_id: 2, message: { message_id: 3, date, from: { id: 1234, is_bot: false }, chat: { id: -100555, type: "supergroup", title: "x" }, text: "/link@ExampleRelayBot" } }
    expect(parseGroupLink(link, now)).toEqual({ senderId: "1234", chatId: "-100555" })
    expect(parseGroupLink({ ...link, message: { ...link.message, text: "/link now" } }, now)).toBeNull()
    expect(parseGroupLink({ ...link, message: { ...link.message, chat: { id: 1234, type: "private" } } }, now)).toBeNull()
    expect(parseGroupLink({ ...link, message: { ...link.message, from: { id: 9, is_bot: true } } }, now)).toBeNull()
    expect(parseGroupLink({ ...link, message: { ...link.message, date: date - 301 } }, now)).toBeNull()
    expect(() => reportInput.parse({ text: "x", idempotencyKey: "fixture-key", chatId: "-1" })).toThrow()
  })
  it("only accepts a plain https Telegram API base", () => {
    vi.stubEnv("TELEGRAM_API_BASE", "")
    expect(telegramApiBase()).toBe("https://api.telegram.org")
    vi.stubEnv("TELEGRAM_API_BASE", "https://bridge.example.workers.dev/")
    expect(telegramApiBase()).toBe("https://bridge.example.workers.dev")
    for (const bad of ["http://bridge.example", "https://u:p@bridge.example", "https://bridge.example/?x=1", "not a url"]) {
      vi.stubEnv("TELEGRAM_API_BASE", bad)
      expect(() => telegramApiBase()).toThrow()
    }
    vi.unstubAllEnvs()
  })
  it("rejects destination injection and bounds bodies even without Content-Length", async () => {
    expect(() => replyInput.parse({ messageId: TOKEN, text: "hello", idempotencyKey: "fixture-key", chatId: "9999" })).toThrow()
    const request = new Request("https://fixture.invalid", { method: "POST", body: JSON.stringify({ text: "x".repeat(100) }) })
    await expect(boundedJson(request, 20)).rejects.toThrow("body_too_large")
  })
})
describe("MCP Events wire protocol", () => {
  it("uses Standard Webhooks exact bytes and preserves event identity on retries", async () => {
    const body = JSON.stringify({ eventId: "evt_fixture", name: "telegram.message.created", timestamp: "2026-10-02T00:00:00Z", data: { pairing_id: TOKEN, message_id: TENANT }, cursor: null })
    const transport = vi.fn(async () => ({ status: 204, body: "" }))
    await sendSigned({ id: "sub_fixture", url: "https://receiver.example/callback", secret: SECRET }, "evt_fixture", body, transport, 1_000_000)
    const [, headers, sent] = transport.mock.calls[0] as unknown as [string, Record<string, string>, string]
    const expected = createHmac("sha256", Buffer.alloc(32, 7)).update(`evt_fixture.1000.${body}`).digest("base64")
    expect(headers["webhook-signature"]).toBe("v1," + expected); expect(headers["webhook-id"]).toBe("evt_fixture")
    expect(headers["X-MCP-Subscription-Id"]).toBe("sub_fixture"); expect(sent).toBe(body)
    await sendSigned({ id: "sub_fixture", url: "https://receiver.example/callback", secret: SECRET }, "evt_fixture", body, transport, 1_001_000)
    const second = transport.mock.calls[1] as unknown as [string, Record<string, string>, string]
    expect(second[1]["webhook-id"]).toBe(headers["webhook-id"]); expect(second[1]["webhook-signature"]).not.toBe(headers["webhook-signature"])
  })
  it("verifies a fresh challenge and rejects redirect/mismatched responses", async () => {
    const p = { id: "sub_fixture", url: "https://receiver.example/callback", secret: SECRET }
    const challenges: string[] = []
    await verifyCallback(p, async (_url, _headers, body) => { const challenge = JSON.parse(body).challenge; challenges.push(challenge); return { status: 200, body: JSON.stringify({ challenge }) } })
    await verifyCallback(p, async (_url, _headers, body) => { const challenge = JSON.parse(body).challenge; challenges.push(challenge); return { status: 200, body: JSON.stringify({ challenge }) } })
    expect(challenges[0]).not.toBe(challenges[1])
    await expect(verifyCallback(p, async () => ({ status: 302, body: "{}" }))).rejects.toThrow("challenge_failed")
    await expect(verifyCallback(p, async () => ({ status: 200, body: '{"challenge":"wrong"}' }))).rejects.toThrow("challenge_failed")
  })
  it("validates key length, rotates both signatures and grants finite expiry", async () => {
    for (const s of ["secret", "whsec_???", "whsec_" + Buffer.alloc(23).toString("base64"), "whsec_" + Buffer.alloc(65).toString("base64")]) expect(() => signingKey(s)).toThrow()
    const oldSecret = "whsec_" + Buffer.alloc(32, 3).toString("base64"), transport = vi.fn(async () => ({ status: 200, body: "" }))
    await sendSigned({ id: "sub", url: "https://receiver.example", secret: SECRET, oldSecret }, "evt", "{}", transport, 1_000_000)
    const headers = (transport.mock.calls[0] as unknown as [string, Record<string, string>])[1]
    expect(headers["webhook-signature"]).toBe(`${signWebhook(SECRET, "evt", 1000, "{}")} ${signWebhook(oldSecret, "evt", 1000, "{}")}`)
    expect(subscriptionExpiry(1000, 0).getTime()).toBe(1000)
    expect(subscriptionExpiry(null, 0).getTime()).toBe(86_400_000)
    expect(subscriptionId({ tid: TENANT, tokenId: TOKEN }, "https://receiver.example", TENANT))
      .not.toBe(subscriptionId({ tid: TENANT, tokenId: TENANT }, "https://receiver.example", TENANT))
  })
})
describe("callback SSRF defenses", () => {
  it("requires an allowlisted HTTPS hostname without credentials, fragments or custom ports", () => {
    expect(callbackUrl("https://receiver.example/path", ["receiver.example"]).hostname).toBe("receiver.example")
    for (const url of ["http://receiver.example", "https://user:password@receiver.example", "https://receiver.example:8443", "https://receiver.example/#x", "https://127.0.0.1", "https://evil.example", "https://receiver.example.evil.example"]) expect(() => callbackUrl(url, ["receiver.example"])).toThrow()
  })
  it("blocks reserved IPv4/IPv6 and mixed DNS answers on every resolution", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "192.168.0.1", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "2001:db8::1", "2002:a00:1::", "3fff::1"]) expect(publicAddress(ip), ip).toBe(false)
    expect(publicAddress("1.1.1.1")).toBe(true); expect(publicAddress("2606:4700::1111")).toBe(true)
    const mixed = vi.fn(async () => [{ address: "1.1.1.1", family: 4 }, { address: "127.0.0.1", family: 4 }])
    await expect(resolveCallback(new URL("https://receiver.example"), mixed as unknown as typeof import("node:dns/promises").lookup)).rejects.toThrow("blocked_callback_address")
  })
})
describe("retry-safe outbound transport", () => {
  it("restricts Telegram replies to the source and treats unknown delivery as ambiguous", async () => {
    const mock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    expect((await sendTelegramText("1234", "9", "hello", mock)).status).toBe("delivered")
    const options = (mock.mock.calls[0] as unknown as [string, RequestInit])[1], payload = JSON.parse(String(options.body))
    expect(payload.chat_id).toBe("1234"); expect(payload.reply_parameters).toEqual({ message_id: 9, allow_sending_without_reply: false })
    expect(options.redirect).toBe("error"); expect(payload.parse_mode).toBeUndefined()
    const timeout = vi.fn(async () => { throw new Error("simulated timeout") })
    expect((await sendTelegramText("1234", "9", "hello", timeout)).status).toBe("ambiguous")
    expect((await sendTelegramText("1234", "9", "hello", async () => new Response("{}", { status: 500 }))).status).toBe("ambiguous")
    expect((await sendTelegramText("1234", "9", "hello", async () => new Response('{"ok":false,"error_code":429,"parameters":{"retry_after":2}}', { status: 429 }))).retryMs).toBe(2000)
  })
  it("only retries transient event failures, with bounded attempts", () => {
    expect(eventResult(500, 1).status).toBe("pending"); expect(eventResult(500, 8).status).toBe("failed")
    expect(eventResult(410, 1).status).toBe("failed"); expect(eventResult(413, 1).status).toBe("failed")
    expect(eventResult(400, 1).status).toBe("failed"); expect(eventResult(202, 1).status).toBe("delivered")
  })
})
