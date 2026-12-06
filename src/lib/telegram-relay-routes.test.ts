import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AGENT_TOOLS } from "./agent-tools"
const mocks = vi.hoisted(() => ({
  auth: vi.fn(), ingest: vi.fn(), definitions: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), confirm: vi.fn(), read: vi.fn(), reply: vi.fn(),
}))
vi.mock("./baryon-auth", () => ({ baryonSession: mocks.auth }))
vi.mock("./telegram-relay-store", () => ({ ingestTelegram: mocks.ingest, relayEventDefinitions: mocks.definitions,
  subscribeRelay: mocks.subscribe, unsubscribeRelay: mocks.unsubscribe, confirmPairing: mocks.confirm, readTelegram: mocks.read, queueTelegramReply: mocks.reply }))
import { POST as mcp, GET as mcpGet } from "@/app/api/mcp/route"
import { POST as webhook } from "@/app/api/telegram/webhook/route"
import { RelayError } from "./telegram-relay"
const T = "11111111-1111-4111-8111-111111111111", TOKEN = "22222222-2222-4222-8222-222222222222"
beforeEach(() => {
  Object.values(mocks).forEach((fn) => fn.mockReset())
  mocks.auth.mockResolvedValue({ session: { tid: T, tokenId: TOKEN, uid: null, owner: false, role: "management" } })
  vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1"); vi.stubEnv("TELEGRAM_RELAY_TENANT_ID", T)
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:" + "a".repeat(40)); vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "b".repeat(40))
  vi.stubEnv("TELEGRAM_RELAY_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"))
})
afterEach(() => vi.unstubAllEnvs())
const request = (body: unknown) => new Request("https://clinic.example.com/api/mcp", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })
const rpc = (method: string, params?: unknown) => ({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) })
describe("same authenticated MCP endpoint", () => {
  it("advertises the actual event version and negotiates unsupported initialize versions", async () => {
    const discovery = await (await mcp(request(rpc("server/discover")))).json()
    expect(discovery.result.supportedVersions).toContain("2026-07-28"); expect(discovery.result.capabilities.events).toEqual({})
    const legacy = await (await mcp(request(rpc("initialize", { protocolVersion: "invented" })))).json()
    expect(legacy.result.protocolVersion).toBe("2025-06-18")
    const events = await (await mcp(request(rpc("initialize", { protocolVersion: "2026-07-28" })))).json()
    expect(events.result.protocolVersion).toBe("2026-07-28")
  })
  it("preserves existing tools and disables all relay surfaces by default", async () => {
    vi.stubEnv("TELEGRAM_RELAY_ENABLED", "0")
    const list = await (await mcp(request(rpc("tools/list")))).json()
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["vishnu_api_guide", "vishnu_get", "vishnu_write", ...AGENT_TOOLS.map((t) => t.name)])
    expect((await (await mcp(request(rpc("events/list")))).json()).error.code).toBe(-32601)
    expect(mocks.definitions).not.toHaveBeenCalled()
    expect(mcpGet(new Request("https://clinic.example.com/api/mcp", { headers: { Authorization: "Bearer fixture" } })).status).toBe(405)
  })
  it("binds lifecycle requests to the server-derived token principal", async () => {
    mocks.definitions.mockResolvedValue([{ name: "telegram.message.created" }]); mocks.subscribe.mockResolvedValue({ id: "sub_fixture" }); mocks.unsubscribe.mockResolvedValue({})
    await mcp(request(rpc("events/list")))
    const params = { name: "telegram.message.created", arguments: { pairing_id: T }, delivery: { mode: "webhook", url: "https://receiver.example", secret: "fixture" } }
    await mcp(request(rpc("events/subscribe", params))); await mcp(request(rpc("events/unsubscribe", params)))
    expect(mocks.definitions).toHaveBeenCalledWith({ tid: T, tokenId: TOKEN })
    expect(mocks.subscribe).toHaveBeenCalledWith({ tid: T, tokenId: TOKEN }, params)
    expect(mocks.unsubscribe).toHaveBeenCalledWith({ tid: T, tokenId: TOKEN }, params)
  })
  it("categorizes callback failure without exposing secrets or URLs", async () => {
    mocks.subscribe.mockRejectedValue(new RelayError("challenge_failed"))
    const result = await (await mcp(request(rpc("events/subscribe", { secret: "sensitive-fixture-value" })))).json()
    expect(result.error).toEqual({ code: -32015, message: "CallbackEndpointError", data: { reason: "challenge_failed" } })
    expect(JSON.stringify(result)).not.toContain("sensitive-fixture-value")
  })
  it("requires bearer authentication and handles malformed batches and notifications safely", async () => {
    mocks.auth.mockResolvedValueOnce(null)
    const denied = await mcp(request(rpc("server/discover"))); expect(denied.status).toBe(401); expect(denied.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource")
    const malformed = await (await mcp(request([null, { jsonrpc: "2.0", id: 2, method: "ping" }]))).json()
    expect(malformed[0].error.code).toBe(-32600); expect(malformed[1].result).toEqual({})
    expect((await mcp(request({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202)
  })
})
describe("enqueue-only Telegram webhook", () => {
  const webhookRequest = (secret: string, body = "{}") => new Request("https://clinic.example.com/api/telegram/webhook", {
    method: "POST", body, headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
  })
  it("rejects bad authentication before parsing or accessing state", async () => {
    expect((await webhook(webhookRequest("wrong", "invalid JSON"))).status).toBe(401)
    expect(mocks.ingest).not.toHaveBeenCalled()
  })
  it("only enqueues authenticated bounded input; disabled and oversized bodies fail closed", async () => {
    const network = vi.fn(); vi.stubGlobal("fetch", network)
    try {
      expect((await webhook(webhookRequest("b".repeat(40), '{"update_id":1}'))).status).toBe(200)
      expect(mocks.ingest).toHaveBeenCalledWith({ update_id: 1 }); expect(network).not.toHaveBeenCalled()
      expect((await webhook(webhookRequest("b".repeat(40), "x".repeat(33_000)))).status).toBe(413)
      vi.stubEnv("TELEGRAM_RELAY_ENABLED", "0")
      expect((await webhook(webhookRequest("b".repeat(40)))).status).toBe(503)
    } finally { vi.unstubAllGlobals() }
  })
})
