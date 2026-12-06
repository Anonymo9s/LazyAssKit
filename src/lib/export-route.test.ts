import { beforeEach, describe, expect, it, vi } from "vitest"
import { AuthError, type SessionPayload, type LiveUserAccess } from "./session"

const state = vi.hoisted(() => ({ session: null as SessionPayload | null, token: false, active: true, user: undefined as LiveUserAccess | null | undefined }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), read: vi.fn(), audit: vi.fn() }))
vi.mock("@/db", async (original) => ({
  ...await original<typeof import("@/db")>(),
  withTenant: mocks.tenant,
  adminDb: { select: () => ({ from: () => ({ where: () => ({ limit: async () => state.user === null ? [] : [state.user ?? { id: state.session?.uid, tenantId: state.session?.tid, role: state.session?.role, lineId: state.session?.lineId, isOwner: false, active: state.active }] }) }) }) },
}))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => state.token ? { session: state.session } : null }))
vi.mock("@/lib/session", async (original) => ({
  ...await original<typeof import("@/lib/session")>(),
  requireSession: async () => {
    if (!state.session) throw new AuthError(401, "ورود لازم است")
    return state.session
  },
}))
vi.mock("@/lib/export-data", () => ({ readExport: mocks.read }))
vi.mock("@/lib/audit", () => ({ logAudit: mocks.audit }))

import { GET } from "@/app/api/v1/exports/route"
const request = (query = "section=patients") => GET(new Request(`http://localhost/api/v1/exports?${query}`), {})
let counter = 0
beforeEach(() => {
  vi.clearAllMocks()
  state.session = { uid: `synthetic-${++counter}`, tid: "tenant-a", role: "management", lineId: null, exp: 9999999999 }
  state.token = false; state.active = true; state.user = undefined
  mocks.tenant.mockImplementation(async (_tid, fn) => fn({
    select: () => ({ from: () => ({ limit: async () => [{ config: {} }] }) }),
  }))
  mocks.read.mockResolvedValue({ headers: ["نام", "تلفن"], rows: [["ساختگی", "09000000001"]] })
  mocks.audit.mockResolvedValue(undefined)
})

describe("human management export endpoint", () => {
  it("uses current role instead of a previously signed management role", async () => {
    state.user = { id: state.session!.uid!, tenantId: "tenant-a", active: true, role: "line", lineId: "line-b", isOwner: false }
    expect((await request()).status).toBe(403)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("allows a current promotion and rejects deleted users", async () => {
    state.session!.role = "line"
    state.user = { id: state.session!.uid!, tenantId: "tenant-a", active: true, role: "management", lineId: null, isOwner: false }
    expect((await request()).status).toBe(200)
    state.user = null
    expect((await request()).status).toBe(401)
  })
  it.each(["secretary", "sales", "line"] as const)("denies %s before reading data", async (role) => {
    state.session!.role = role
    expect((await request()).status).toBe(403)
    expect(mocks.tenant).not.toHaveBeenCalled()
  })
  it("denies anonymous and deactivated accounts", async () => {
    state.active = false
    expect((await request()).status).toBe(401)
    state.session = null
    expect((await request()).status).toBe(401)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("denies management-shaped machine tokens", async () => {
    state.token = true; state.session!.uid = null
    const response = await request()
    expect(response.status).toBe(403)
    expect(response.headers.get("Vary")).toBe("Authorization")
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("uses session tenant and audits only metadata before returning private XLSX", async () => {
    const response = await request()
    expect(response.status).toBe(200)
    expect(response.headers.get("Content-Type")).toContain("spreadsheetml.sheet")
    expect(response.headers.get("Cache-Control")).toBe("no-store, private")
    expect(response.headers.get("Vary")).toBe("Cookie")
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="vishnu-patients.xlsx"')
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString()).toBe("PK")
    expect(mocks.tenant).toHaveBeenCalledWith("tenant-a", expect.any(Function))
    expect(mocks.read).toHaveBeenCalledWith(
      expect.anything(),
      "patients",
      "tenant-a",
      undefined,
      undefined,
      expect.objectContaining({ chunk: false, after: null, line: null }),
      { excelLedger: false },
    )
    expect(mocks.audit.mock.calls[0][2]).toEqual({
      action: "export",
      entity: "patients",
      diff: { format: "xlsx", count: 1, from: null, to: null, excelLedger: false },
    })
  })
  it("does not return files when audit fails and does not echo sensitive errors", async () => {
    mocks.audit.mockRejectedValueOnce(new Error("private database detail"))
    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("private database detail")
    expect((await request()).status).toBe(200) // in-flight guard released after failure
  })
  it("rejects unsupported parameters before data access", async () => {
    expect((await request("section=patients&tenant=tenant-b")).status).toBe(400)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("limits each human to three export attempts per minute", async () => {
    for (let n = 0; n < 3; n++) expect((await request()).status).toBe(200)
    const response = await request()
    expect(response.status).toBe(429)
    expect(response.headers.get("Retry-After")).toBe("60")
    expect(mocks.read).toHaveBeenCalledTimes(3)
  })
  it("rejects cash-ledger when excel ledger is off without burning rate limit", async () => {
    for (let n = 0; n < 3; n++) {
      const denied = await request("section=cash-ledger")
      expect(denied.status).toBe(400)
      expect(await denied.json()).toMatchObject({
        error: "این گزارش هنوز فعال نشده؛ از مدیر سیستم بخواهید روشنش کند",
      })
    }
    expect(mocks.read).not.toHaveBeenCalled()
    for (let n = 0; n < 3; n++) expect((await request()).status).toBe(200)
    expect((await request()).status).toBe(429)
  })
  it("serializes exports for the same tenant", async () => {
    let release!: () => void
    mocks.read.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ headers: ["نام"], rows: [] }) }))
    const first = request()
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledOnce())
    try { expect((await request()).status).toBe(429) }
    finally { release() }
    expect((await first).status).toBe(200)
  })
})
