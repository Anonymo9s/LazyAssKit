import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ human: true, safe: true, fail: false }))
const access = vi.hoisted(() => vi.fn())
const execute = vi.hoisted(() => vi.fn())
const stat = vi.hoisted(() => vi.fn())
vi.mock("node:fs/promises", () => ({ access, stat }))
vi.mock("@/db", () => ({ withTenant: async (_tid: string, fn: (tx: unknown) => unknown) => fn({ execute }) }))
vi.mock("@/lib/api-utils", () => ({
  withAuth: (fn: unknown, roles: string[]) => { if (roles.join() !== "management") throw Error("Wrong readiness role"); return fn },
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
vi.mock("@/lib/session", () => ({ isHumanManager: () => state.human }))
import { GET } from "@/app/api/v1/readiness/route"
const request = () => GET(new Request("http://localhost/api/v1/readiness"), { session: { tid: "synthetic" } } as never)
beforeEach(() => {
  vi.clearAllMocks()
  state.human = true; state.safe = true; state.fail = false
  vi.stubEnv("PHOTO_STORAGE_DIR", "synthetic-photos")
  vi.stubEnv("STUDIO_STORAGE_DIR", "synthetic-studio")
  access.mockResolvedValue(undefined)
  stat.mockResolvedValue({ isDirectory: () => true })
  execute.mockImplementation(async () => {
    if (state.fail) throw Error("secret connection details")
    return { rows: [{ safe: state.safe }] }
  })
})
describe("private readiness", () => {
  it("blocks service identities before inspecting infrastructure", async () => {
    state.human = false
    expect((await request()).status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
    expect(access).not.toHaveBeenCalled()
  })
  it("checks safe runtime schema and storage without exposing paths", async () => {
    const response = await request()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ready: true, database: true, storage: true })
    expect(response.headers.get("Cache-Control")).toContain("no-store")
  })
  it("fails safely for privileged runtime, missing storage or DB failure", async () => {
    state.safe = false
    expect((await request()).status).toBe(503)
    state.safe = true; access.mockRejectedValue(Error("private filesystem path"))
    expect((await request()).status).toBe(503)
    state.fail = true
    const response = await request()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toMatch(/secret|private filesystem/)
  })
  it("rejects ordinary files configured as storage directories", async () => {
    stat.mockResolvedValue({ isDirectory: () => false })
    const response = await request()
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ storage: false })
  })
})
