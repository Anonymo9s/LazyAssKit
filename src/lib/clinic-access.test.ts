import { PgDialect } from "drizzle-orm/pg-core"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { patients } from "@/db/schema"
import { AuthError, type LiveUserAccess, type SessionPayload } from "./session"

const TID = "11111111-1111-4111-8111-111111111111"
const UID = "22222222-2222-4222-8222-222222222222"
const OTHER = "33333333-3333-4333-8333-333333333333"
const PHOTO = "44444444-4444-4444-8444-444444444444"
const LINE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

const grants: string[] = []
const state = vi.hoisted(() => ({
  session: null as (SessionPayload & { tokenId?: string; tokenName?: string }) | null,
  token: false,
  user: undefined as LiveUserAccess | null | undefined,
}))
const mocks = vi.hoisted(() => ({
  tenant: vi.fn(),
  readFile: vi.fn(async () => {
    throw new Error("photo bytes")
  }),
}))

vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  withTenant: mocks.tenant,
  adminDb: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () =>
            state.user === null
              ? []
              : [
                  state.user ?? {
                    id: state.session?.uid,
                    tenantId: state.session?.tid,
                    role: state.session?.role,
                    lineId: state.session?.lineId,
                    isOwner: false,
                    active: true,
                  },
                ],
        }),
      }),
    }),
  },
}))
vi.mock("@/lib/baryon-auth", () => ({
  baryonSession: async () => (state.token ? { session: state.session } : null),
}))
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  requireSession: async () => {
    if (!state.session?.uid) throw new AuthError(401, "ورود لازم است")
    return state.session
  },
}))
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  readFile: mocks.readFile,
}))

import { GET as photoBytes } from "@/app/api/v1/photos/[id]/route"
import { POST as issueConfirmation } from "@/app/api/v1/mcp/write-confirmations/route"
import { POST as mcp } from "@/app/api/mcp/route"
import { checkMcpPath } from "./mcp"
import {
  confirmationMatchesWrite,
  issueMcpWriteConfirmation,
  mcpWriteBodyDigest,
  verifyMcpWriteConfirmation,
} from "./mcp-write-confirm"
import { canReadOwner, lineScope, ownerScope } from "./scope"

const dialect = new PgDialect()
const network = vi.fn(async (_url: string) => new Response('{"ok":true}', { status: 201 }))

function human(role: SessionPayload["role"] = "management") {
  state.token = false
  state.session = { uid: UID, tid: TID, role, lineId: role === "line" ? LINE : null, owner: role === "management", exp: 9_999_999_999 }
  state.user = {
    id: UID,
    tenantId: TID,
    active: true,
    role,
    lineId: state.session.lineId,
    isOwner: role === "management",
  }
}

function machine() {
  state.token = true
  state.session = {
    uid: null,
    tid: TID,
    role: "management",
    lineId: null,
    owner: false,
    exp: 9_999_999_999,
    tokenId: OTHER,
    tokenName: "ChatGPT MCP",
  }
}

function fakeTx() {
  return {
    execute: async () => undefined,
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (grants.length ? [{ id: "spent" }] : []),
        }),
      }),
    }),
    insert: () => ({
      values: async (value: { diff?: { jti?: string } }) => {
        if (value.diff?.jti) grants.push(value.diff.jti)
      },
    }),
  }
}

beforeAll(() => {
  process.env.SESSION_SECRET ??= "test-only-session-secret-0000000000000000"
})

beforeEach(() => {
  vi.clearAllMocks()
  grants.length = 0
  human()
  mocks.tenant.mockImplementation(async (_tid: string, fn: (tx: ReturnType<typeof fakeTx>) => unknown) => fn(fakeTx()))
  network.mockClear()
  vi.stubGlobal("fetch", network)
})

describe("line users and the shared pool", () => {
  it("does not add origin_line_id is null to owner reads", () => {
    const session = { role: "line" as const, lineId: LINE }
    const owned = dialect.sqlToQuery(ownerScope(session, patients.originLineId)!)
    const worked = dialect.sqlToQuery(lineScope(session, patients.originLineId)!)
    expect(owned.sql).toBe(worked.sql)
    expect(owned.sql).not.toContain("is null")
    expect(owned.params).toEqual([LINE])
    expect(canReadOwner(session, null)).toBe(false)
    expect(canReadOwner(session, LINE)).toBe(true)
  })
})

describe("sales photo bytes", () => {
  it("refuses the file before reading it", async () => {
    human("sales")
    const response = await photoBytes(new Request(`http://localhost/api/v1/photos/${PHOTO}`), {
      params: Promise.resolve({ id: PHOTO }),
    })
    expect(response.status).toBe(403)
    expect(mocks.tenant).not.toHaveBeenCalled()
    expect(mocks.readFile).not.toHaveBeenCalled()
  })
})

describe("baryon write confirmation", () => {
  const write = (args: Record<string, unknown>) =>
    mcp(
      new Request("https://clinic.example.com/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer fixture" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "vishnu_write", arguments: args },
        }),
      }),
    )

  it("rejects a model approval and a token the machine minted for itself", async () => {
    expect(checkMcpPath("/mcp/write-confirmations", true).ok).toBe(false)
    machine()
    const refused = await issueConfirmation(
      new Request("http://localhost/api/v1/mcp/write-confirmations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "POST", path: "/lines", body: { code: "Q" } }),
      }),
      {},
    )
    expect(refused.status).toBe(403)
    expect(mocks.tenant).not.toHaveBeenCalled()

    const unconfirmed = await (await write({ method: "POST", path: "/lines", body: { code: "Q" }, confirm: true })).json()
    expect(unconfirmed.result.isError).toBe(true)
    expect(unconfirmed.result.content[0].text).not.toMatch(/^HTTP/)
    expect(network).not.toHaveBeenCalled()
  })

  it("forwards one exact human-confirmed write and refuses reuse, mismatch, and other tenants", async () => {
    human()
    const issued = await issueConfirmation(
      new Request("http://localhost/api/v1/mcp/write-confirmations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "POST", path: "/lines", body: { name: "x", code: "Q" } }),
      }),
      {},
    )
    expect(issued.status).toBe(200)
    const { confirmationToken } = (await issued.json()) as { confirmationToken: string }
    const verified = verifyMcpWriteConfirmation(confirmationToken)
    if (!verified.ok) throw new Error("issued token did not verify")
    expect(mcpWriteBodyDigest({ code: "Q", name: "x" })).toBe(verified.payload.bodySha256)

    machine()
    const ok = await (
      await write({ method: "POST", path: "/lines", body: { code: "Q", name: "x" }, confirmation: confirmationToken })
    ).json()
    expect(ok.result.isError).toBe(false)
    expect(ok.result.content[0].text).toContain("HTTP 201")
    expect(network).toHaveBeenCalledTimes(1)
    expect(network.mock.calls[0][0]).toContain("/api/v1/lines")

    const again = await (
      await write({ method: "POST", path: "/lines", body: { code: "Q", name: "x" }, confirmation: confirmationToken })
    ).json()
    expect(again.result.isError).toBe(true)
    expect(network).toHaveBeenCalledTimes(1)

    const other = issueMcpWriteConfirmation({
      tid: OTHER,
      uid: UID,
      method: "POST",
      path: "/lines",
      body: { code: "Q", name: "x" },
    })
    expect(confirmationMatchesWrite(other.payload, { tid: TID, method: "POST", path: "/lines", body: { code: "Q", name: "x" } })).toBe(false)
    const crossed = await (
      await write({
        method: "POST",
        path: "/lines",
        body: { code: "Q", name: "x" },
        confirmation: other.confirmationToken,
      })
    ).json()
    expect(crossed.result.isError).toBe(true)
    expect(network).toHaveBeenCalledTimes(1)

    const sms = issueMcpWriteConfirmation({ tid: TID, uid: UID, method: "POST", path: "/sms/send-queued", body: {} })
    const blocked = await (
      await write({ method: "POST", path: "/sms/send-queued", confirmation: sms.confirmationToken })
    ).json()
    expect(blocked.result.isError).toBe(true)
    expect(blocked.result.content[0].text).not.toMatch(/^HTTP/)
    expect(network).toHaveBeenCalledTimes(1)
  })

  it("rejects a tampered or expired confirmation", () => {
    const issued = issueMcpWriteConfirmation(
      { tid: TID, uid: UID, method: "PATCH", path: "/patients/x", body: { name: "a" } },
      1_000_000,
    )
    const flipped = issued.confirmationToken.slice(0, -1) + (issued.confirmationToken.endsWith("A") ? "B" : "A")
    expect(verifyMcpWriteConfirmation(flipped, 1_000_000).ok).toBe(false)
    expect(verifyMcpWriteConfirmation(issued.confirmationToken, 1_000_000 + 6 * 60 * 1000).ok).toBe(false)
    expect(verifyMcpWriteConfirmation(issued.confirmationToken, 1_000_000 + 60_000).ok).toBe(true)
  })
})
