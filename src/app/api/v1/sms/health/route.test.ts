import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ human: true, health: null as null | Record<string, unknown> }))

vi.mock("@/lib/api-utils", () => ({
  withAuth: (fn: unknown, roles: string[]) => {
    if (roles.join() !== "management") throw new Error("Wrong health role")
    return fn
  },
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
vi.mock("@/lib/session", () => ({ isHumanManager: () => state.human }))
vi.mock("@/lib/sms", () => ({
  probeSmsProviderHealth: async () => state.health,
}))

import { GET } from "./route"

beforeEach(() => {
  state.human = true
  state.health = {
    ok: true,
    provider: "ssmss",
    configured: true,
    sendEnabled: false,
    credit: 10,
    lines: ["3000100"],
  }
})

describe("GET /api/v1/sms/health", () => {
  it("blocks non-managers before probing", async () => {
    state.human = false
    const res = await GET(new Request("http://localhost/api/v1/sms/health"), {
      session: { tid: "t" },
    } as never)
    expect(res.status).toBe(403)
  })

  it("returns probe result without sending", async () => {
    const res = await GET(new Request("http://localhost/api/v1/sms/health"), {
      session: { tid: "t" },
    } as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      ok: true,
      provider: "ssmss",
      sendEnabled: false,
      credit: 10,
    })
    expect(res.headers.get("Cache-Control")).toContain("no-store")
  })

  it("503 when probe fails", async () => {
    state.health = {
      ok: false,
      provider: "ssmss",
      configured: true,
      sendEnabled: false,
      credit: null,
      lines: null,
      error: "خواندن اعتبار/خط از سرویس‌دهنده ممکن نشد",
    }
    const res = await GET(new Request("http://localhost/api/v1/sms/health"), {
      session: { tid: "t" },
    } as never)
    expect(res.status).toBe(503)
  })
})
