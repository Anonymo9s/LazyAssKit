import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({ tokenSession: null as unknown, cookie: null as unknown, user: null as unknown,
  verify: vi.fn(), create: vi.fn(), settings: vi.fn(), revoke: vi.fn() }))
vi.mock("./baryon-auth", () => ({ baryonSession: vi.fn(async () => state.tokenSession) }))
vi.mock("./session", async (original) => ({ ...await original<typeof import("./session")>(), requireSession: vi.fn(async () => state.cookie) }))
vi.mock("@node-rs/argon2", () => ({ verify: state.verify }))
vi.mock("@/db", async () => ({ schema: await import("@/db/schema"),
  adminDb: { select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(state.user ? [state.user] : []) }) }) }) },
  withTenant: async (_tid: string, fn: (tx: unknown) => Promise<unknown>) => { void _tid; return fn({ select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([{ passwordHash: "test-only-hash" }]) }) }) }) }) },
}))
vi.mock("./telegram-relay-store", () => ({ createPairing: state.create, relaySettings: state.settings, revokePairings: state.revoke }))
import { POST, GET, DELETE } from "@/app/api/v1/telegram/pairing/route"
const T = "11111111-1111-4111-8111-111111111111", U = "33333333-3333-4333-8333-333333333333", TOKEN = "22222222-2222-4222-8222-222222222222"
const owner = { uid: U, tid: T, role: "management", owner: true, lineId: null, exp: 2_000_000_000 }
beforeEach(() => {
  state.tokenSession = null; state.cookie = owner
  state.user = { id: U, tenantId: T, active: true, role: "management", isOwner: true, lineId: null }
  state.verify.mockReset().mockResolvedValue(true); state.create.mockReset().mockResolvedValue({ challenge: "fixture" }); state.settings.mockReset().mockResolvedValue({ enabled: true }); state.revoke.mockReset().mockResolvedValue(undefined)
  vi.stubEnv("TELEGRAM_RELAY_ENABLED", "1")
})
afterEach(() => vi.unstubAllEnvs())
const req = (method = "POST", origin = "https://clinic.example.com") => new Request("https://clinic.example.com/api/v1/telegram/pairing", {
  method, headers: { Origin: origin, "Content-Type": "application/json", host: "clinic.example.com" },
  ...(method === "POST" ? { body: JSON.stringify({ tokenId: TOKEN, senderId: "1234", chatId: "1234", password: "test-only-password" }) } : {}),
})
describe("human owner pairing authorization", () => {
  it("denies bearer/service tokens and revoked owner access", async () => {
    state.tokenSession = { session: { ...owner, uid: null, owner: false, tokenId: TOKEN } }
    expect((await POST(req(), {})).status).toBe(403); expect(state.create).not.toHaveBeenCalled()
    state.tokenSession = null; state.user = { id: U, tenantId: T, active: true, role: "management", isOwner: false, lineId: null }
    expect((await GET(req("GET"), {})).status).toBe(403)
  })
  it("requires same-origin and password reauthentication; never forwards password into state", async () => {
    expect((await POST(req("POST", "https://evil.example"), {})).status).toBe(403)
    state.verify.mockResolvedValueOnce(false)
    expect((await POST(req(), {})).status).toBe(403); expect(state.create).not.toHaveBeenCalled()
    expect((await POST(req(), {})).status).toBe(201)
    expect(state.create).toHaveBeenCalledWith(owner, { tokenId: TOKEN, senderId: "1234", chatId: "1234" })
    expect(JSON.stringify(state.create.mock.calls)).not.toContain("test-only-password")
  })
  it("keeps disabled setup inert and requires same-origin revocation", async () => {
    vi.stubEnv("TELEGRAM_RELAY_ENABLED", "0")
    expect((await GET(req("GET"), {})).status).toBe(200); expect(state.settings).not.toHaveBeenCalled()
    expect((await POST(req(), {})).status).toBe(503); expect(state.create).not.toHaveBeenCalled()
    expect((await DELETE(req("DELETE", "https://evil.example"), {})).status).toBe(403); expect(state.revoke).not.toHaveBeenCalled()
  })
})
