import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"

const TID = "11111111-1111-4111-8111-111111111111"
const UID = "22222222-2222-4222-8222-222222222222"
const TOKEN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const ROW = "33333333-3333-4333-8333-333333333333"

const state = vi.hoisted(() => ({
  session: null as (SessionPayload & { tokenId?: string; tokenName?: string }) | null,
}))

vi.mock("@/lib/api-utils", async (original) => {
  const actual = await original<typeof import("@/lib/api-utils")>()
  return {
    ...actual,
    withAuth:
      (handler: (req: Request, ctx: { session: SessionPayload }) => Promise<Response>) =>
      async (req: Request) => {
        if (!state.session) return actual.jsonError(401, "وارد نشده‌اید")
        return handler(req, { session: state.session })
      },
  }
})

vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  withTenant: async (_tid: string, fn: (tx: unknown) => unknown) =>
    fn({
      insert: () => ({ values: async () => undefined }),
    }),
}))

import { issueSmsConfirmation } from "./sms-dispatch"
import { POST as issueSendConfirmation } from "@/app/api/v1/sms/send-confirmations/route"
import { verifySmsSendApproval } from "./sms-send-approval"

beforeEach(() => {
  process.env.SESSION_SECRET ??= "test-only-session-secret-0000000000000000"
  state.session = {
    uid: UID,
    tid: TID,
    role: "management",
    lineId: null,
    owner: true,
    exp: 9999999999,
  }
})

describe("POST /sms/send-confirmations", () => {
  const preview = () =>
    issueSmsConfirmation({
      tenantId: TID,
      userId: TOKEN_ID,
      actor: "token",
      scope: "operational",
      campaignId: null,
      mode: "queued",
      ids: [ROW],
      rowDigest: "b".repeat(64),
    }).confirmationToken

  it("issues a human stamp for a valid preview and refuses baryon sessions", async () => {
    const confirmationToken = preview()
    const issued = await issueSendConfirmation(
      new Request("http://localhost/api/v1/sms/send-confirmations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken }),
      }),
      {},
    )
    expect(issued.status).toBe(200)
    const body = (await issued.json()) as { confirmationToken: string }
    const verified = verifySmsSendApproval(body.confirmationToken)
    expect(verified.ok).toBe(true)

    state.session = {
      uid: null,
      tid: TID,
      role: "management",
      lineId: null,
      owner: false,
      exp: 9999999999,
      tokenId: TOKEN_ID,
      tokenName: "Vishnu Keeper",
    }
    const refused = await issueSendConfirmation(
      new Request("http://localhost/api/v1/sms/send-confirmations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmationToken }),
      }),
      {},
    )
    expect(refused.status).toBe(403)
  })
})
