import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({ status: 204, dns: [{ address: "1.1.1.1", family: 4 }], options: null as Record<string, unknown> | null, requests: 0 }))
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => state.dns) }))
vi.mock("node:https", async () => {
  const { EventEmitter } = await import("node:events")
  return { request: vi.fn((_url: URL, options: Record<string, unknown>, respond: (res: unknown) => void) => {
    state.options = options; state.requests++
    const request = Object.assign(new EventEmitter(), {
      end: (_body: string) => { void _body; queueMicrotask(() => {
        const response = Object.assign(new EventEmitter(), { statusCode: state.status,
          destroy: (error: Error) => response.emit("error", error) })
        respond(response); response.emit("end")
      }) }, destroy: (error: Error) => request.emit("error", error),
    })
    return request
  }) }
})
import { resolveCallback, webhookTransport } from "./mcp-events"
beforeEach(() => { state.status = 204; state.requests = 0; state.options = null; state.dns = [{ address: "1.1.1.1", family: 4 }]; vi.stubEnv("MCP_EVENTS_CALLBACK_HOSTS", "receiver.example") })
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })
describe("real callback transport with mocked DNS and HTTPS sockets", () => {
  it("pins the validated IP and preserves the hostname for TLS", async () => {
    expect(await webhookTransport("https://receiver.example/callback", {}, "{}")).toEqual({ status: 204, body: "" })
    expect(state.options!.agent).toBe(false); expect(state.options!.servername).toBe("receiver.example")
    const callback = vi.fn(), pinned = state.options!.lookup as (hostname: string, options: unknown, callback: (...args: unknown[]) => void) => void
    pinned("receiver.example", {}, callback); expect(callback).toHaveBeenCalledWith(null, "1.1.1.1", 4)
  })
  it("re-resolves on each connection and blocks rebinding before socket creation", async () => {
    await webhookTransport("https://receiver.example/callback", {}, "{}")
    state.dns = [{ address: "127.0.0.1", family: 4 }]
    await expect(webhookTransport("https://receiver.example/callback", {}, "{}")).rejects.toThrow("blocked_callback_address")
    expect(state.requests).toBe(1)
  })
  it("does not follow redirects", async () => {
    state.status = 302
    await expect(webhookTransport("https://receiver.example/callback", {}, "{}")).rejects.toThrow("callback_redirect")
    expect(state.requests).toBe(1)
  })
  it("bounds DNS verification time", async () => {
    vi.useFakeTimers()
    const result = resolveCallback(new URL("https://receiver.example"), (() => new Promise(() => {})) as unknown as typeof import("node:dns/promises").lookup)
    const rejected = expect(result).rejects.toThrow("timeout")
    await vi.advanceTimersByTimeAsync(5001); await rejected
  })
})
