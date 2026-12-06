import { beforeEach, describe, expect, it, vi } from "vitest"
import { AuthError, type SessionPayload } from "./session"

const state = vi.hoisted(() => ({ session: null as SessionPayload | null }))
vi.mock("@/db", async (original) => ({
  ...await original<typeof import("@/db")>(),
  adminDb: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: state.session?.uid,
              tenantId: state.session?.tid,
              role: state.session?.role,
              lineId: null,
              isOwner: false,
              active: true,
            },
          ],
        }),
      }),
    }),
  },
}))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => null }))
vi.mock("@/lib/session", async (original) => ({
  ...await original<typeof import("@/lib/session")>(),
  requireSession: async () => {
    if (!state.session) throw new AuthError(401, "ورود لازم است")
    return state.session
  },
}))

import { POST } from "@/app/api/v1/baryon/chat/route"

beforeEach(() => {
  state.session = {
    uid: "synthetic-user",
    tid: "tenant-a",
    role: "management",
    lineId: null,
    owner: false,
    exp: 9999999999,
  }
})

describe("baryon chat removed", () => {
  it("returns 410 with stable code", async () => {
    const response = await POST(
      new Request("http://localhost/api/v1/baryon/chat", {
        method: "POST",
        headers: { cookie: "lak_session=synthetic", "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "سلام" }] }),
      }),
      {},
    )
    expect(response.status).toBe(410)
    const data = await response.json()
    expect(data.code).toBe("baryon_chat_removed")
  })
})
