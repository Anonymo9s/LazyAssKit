// ابزارهای دستیار (LazyAss Keeper؛ نام قبلی GrokBot هنوز برای پیامک پذیرفته می‌شود)
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"

const UUID = "123e4567-e89b-42d3-a456-426614174000"
const TOKEN_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const TOKEN_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const TENANT = "11111111-1111-4111-8111-111111111111"

const state = vi.hoisted(() => ({ session: null as (SessionPayload & { tokenId: string; tokenName: string }) | null }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn() }))
vi.mock("@/db", async (original) => ({ ...await original<typeof import("@/db")>(), withTenant: mocks.tenant }))
vi.mock("@/lib/baryon-auth", () => ({ baryonSession: async () => state.session ? { session: state.session } : null }))
vi.mock("@/lib/sms", async (original) => ({ ...await original<typeof import("@/lib/sms")>(), smsConfigured: () => false }))

import { AGENT_TOOLS, agentTool, buildAgentRequest, type AgentRequest } from "./agent-tools"
import { auditDiff } from "./audit"
import { checkMcpPath } from "./mcp"
import { issueSmsConfirmation } from "./sms-dispatch"
import { issueSmsSendApproval } from "./sms-send-approval"
import { POST as sendQueued } from "@/app/api/v1/sms/send-queued/route"
import { POST as mcp } from "@/app/api/mcp/route"

beforeAll(() => {
  process.env.SESSION_SECRET ??= "test-only-session-secret-0000000000000000"
})

beforeEach(() => {
  vi.clearAllMocks()
  state.session = {
    uid: null,
    tid: TENANT,
    role: "management",
    lineId: null,
    owner: false,
    exp: 9999999999,
    tokenId: TOKEN_A,
    tokenName: "Vishnu Keeper",
  }
  mocks.tenant.mockImplementation(async (_tid: string, fn: (tx: unknown) => unknown) =>
    fn({
      execute: async () => ({ rows: [] }),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: async () => undefined,
      }),
    }),
  )
})

/** آرگومانِ معتبرِ ساختگی برای هر کلیدِ شِما */
function sampleArgs(name: string): Record<string, unknown> {
  const props = (agentTool(name)!.inputSchema.properties ?? {}) as Record<string, unknown>
  const values: Record<string, unknown> = {
    id: UUID, campaignId: UUID, body: {}, day: "2026-11-02", week: "2026-11-02", from: "2026-10-01", to: "2026-10-31",
    scope: "operational",
    confirm: true,
    confirmationToken: "x.y",
    confirmation: "human.stamp",
    analysisText: "تحلیل آزمایشی",
  }
  return Object.fromEntries(Object.keys(props).filter((k) => k in values).map((k) => [k, values[k]]))
}

describe("agent tool registry", () => {
  it("نام‌ها یکتا هستند و هیچ ابزاری مستأجر را از ورودی نمی‌گیرد", () => {
    expect(new Set(AGENT_TOOLS.map((t) => t.name)).size).toBe(AGENT_TOOLS.length)
    for (const tool of AGENT_TOOLS) {
      const keys = Object.keys((tool.inputSchema.properties ?? {}) as object)
      expect(keys.some((k) => /tenant|tid/i.test(k)), tool.name).toBe(false)
    }
  })

  it("ابزار استودیو دیگر در فهرست نیست", () => {
    expect(AGENT_TOOLS.some((t) => t.name.startsWith("studio_"))).toBe(false)
  })

  it("هیچ ابزاری به کاربر، توکن، ورود، تنظیمات یا استقرار نمی‌رسد", () => {
    for (const tool of AGENT_TOOLS) {
      const built = buildAgentRequest(tool, sampleArgs(tool.name)) as AgentRequest
      expect("error" in built, tool.name).toBe(false)
      expect(built.path).not.toMatch(/^\/(users|api-tokens|auth|oauth|office|tenant-settings|deploy)/)
      expect(built.method === "GET").toBe(!tool.write)
    }
  })

  it("شناسهٔ دست‌کاری‌شده مسیر را عوض نمی‌کند", () => {
    for (const bad of ["../users", `${UUID}/../../users`, "x", 5]) {
      expect(buildAgentRequest(agentTool("patient_update")!, { id: bad, body: {} })).toHaveProperty("error")
    }
    expect(buildAgentRequest(agentTool("visits_day")!, { day: "2026-11-02&x=1" })).toHaveProperty("error")
  })

  it("همهٔ ابزارهای صف/ارسال پیامک و تحلیل کمپین علامتِ sms دارند", () => {
    const sms = AGENT_TOOLS.filter((t) => t.sms).map((t) => t.name).sort()
    expect(sms).toEqual([
      "campaign_queue_batch",
      "sms_analysis_claim",
      "sms_analysis_complete",
      "sms_analysis_list_pending",
      "sms_enqueue_recalls",
      "sms_enqueue_reminders",
      "sms_preview",
      "sms_send",
    ])
  })

  it("ارسال پیامک بدون confirm:true یا مهر انسانی ساخته نمی‌شود", () => {
    const send = agentTool("sms_send")!
    expect(buildAgentRequest(send, { confirmationToken: "x.y" })).toHaveProperty("error")
    expect(buildAgentRequest(send, { confirmationToken: "x.y", confirm: "true" })).toHaveProperty("error")
    expect(buildAgentRequest(send, { confirmationToken: "x.y", confirm: true })).toHaveProperty("error")
    expect(
      buildAgentRequest(send, { confirmationToken: "x.y", confirmation: "human.stamp", confirm: true }),
    ).toEqual({
      method: "POST",
      path: "/sms/send-queued",
      body: { confirmationToken: "x.y", confirmation: "human.stamp" },
    })
    expect((buildAgentRequest(agentTool("sms_preview")!, { scope: "operational" }) as AgentRequest).body).toEqual({
      scope: "operational", mode: "queued",
    })
  })

  it("نوشتنِ عمومی به پیامک و تنظیمات مستأجر بسته است", () => {
    expect(checkMcpPath("/tenant-settings", true).ok).toBe(false)
    expect(checkMcpPath("/tenant-settings", false).ok).toBe(true)
    expect(checkMcpPath("/sms/preview", true).ok).toBe(false)
  })
})

describe("agent tool routes", () => {
  it("هر ابزار به فایلِ route و متدِ موجود در /api/v1 می‌رسد", () => {
    for (const tool of AGENT_TOOLS) {
      const built = buildAgentRequest(tool, sampleArgs(tool.name)) as AgentRequest
      const dir = built.path.split("/").filter(Boolean).map((seg) => (seg === UUID ? "[id]" : seg)).join("/")
      const file = join(process.cwd(), "src/app/api/v1", dir, "route.ts")
      expect(existsSync(file), `${tool.name}: ${file}`).toBe(true)
      expect(readFileSync(file, "utf8"), `${tool.name}: ${built.method}`).toMatch(
        new RegExp("export (?:const|async function|function) " + built.method + "[^A-Za-z]"),
      )
    }
  })
})

describe("audit attribution", () => {
  it("کارِ توکن شناسهٔ توکن را دارد، کارِ انسان نه", () => {
    const entry = { action: "update", entity: "appointment", diff: { status: "done" } }
    expect(auditDiff(entry, null, TOKEN_A)).toEqual({ status: "done", viaToken: TOKEN_A })
    expect(auditDiff(entry, "user-1", TOKEN_A)).toEqual({ status: "done" })
    expect(auditDiff({ action: "create", entity: "x" }, null, TOKEN_A)).toEqual({ viaToken: TOKEN_A })
    expect(auditDiff(entry, null, null)).toEqual({ status: "done" })
  })
})

describe("SMS send with a token", () => {
  const UID = "99999999-9999-4999-8999-999999999999"
  const confirmation = (userId: string, actor: "user" | "token") =>
    issueSmsConfirmation({
      tenantId: TENANT, userId, actor, scope: "operational", campaignId: null, mode: "queued", ids: [UUID], rowDigest: "a".repeat(64),
    }).confirmationToken
  const humanStamp = (previewToken: string) =>
    issueSmsSendApproval({ tid: TENANT, uid: UID, confirmationToken: previewToken }).confirmationToken
  const send = (token: string, approval?: string) =>
    sendQueued(new Request("http://localhost/api/v1/sms/send-queued", {
      method: "POST",
      headers: { authorization: "Bearer lak_synthetic" },
      body: JSON.stringify({
        confirmationToken: token,
        ...(approval === undefined ? {} : { confirmation: approval }),
      }),
    }), {})

  it("بدون مهر انسانی حتی با تأیید خودِ توکن رد می‌شود", async () => {
    expect((await send(confirmation(TOKEN_A, "token"))).status).toBe(403)
    expect(mocks.tenant).not.toHaveBeenCalled()
  })

  it("با مهر مدیر انسانی از گارد می‌گذرد (سپس پیکربندی پیامک)", async () => {
    const preview = confirmation(TOKEN_A, "token")
    expect((await send(preview, humanStamp(preview))).status).toBe(409)
  })

  it("نام‌های قبلی LazyAss Keeper و GrokBot هم برای پیامک پذیرفته می‌شوند", async () => {
    const preview = confirmation(TOKEN_A, "token")
    const stamp = humanStamp(preview)
    state.session = { ...state.session!, tokenName: "LazyAss Keeper" }
    expect((await send(preview, stamp)).status).toBe(409)
    state.session = { ...state.session!, tokenName: "GrokBot" }
    expect((await send(preview, humanStamp(preview))).status).toBe(409)
  })

  it("تأییدِ توکنِ دیگر یا تأییدِ انسان پذیرفته نمی‌شود", async () => {
    const other = confirmation(TOKEN_B, "token")
    expect((await send(other, humanStamp(other))).status).toBe(403)
    const humanPreview = confirmation(TOKEN_A, "user")
    expect((await send(humanPreview, humanStamp(humanPreview))).status).toBe(403)
  })

  it("توکنِ ChatGPT یا هر نامِ دیگری نمی‌فرستد", async () => {
    state.session = { ...state.session!, tokenName: "ChatGPT MCP" }
    const preview = confirmation(TOKEN_A, "token")
    expect((await send(preview, humanStamp(preview))).status).toBe(403)
  })

  it("توکن بدون نقش مدیریت نمی‌فرستد", async () => {
    state.session = { ...state.session!, role: "secretary" }
    const preview = confirmation(TOKEN_A, "token")
    expect((await send(preview, humanStamp(preview))).status).toBe(403)
  })
})

describe("MCP transport", () => {
  const call = (name: string, args: Record<string, unknown>) =>
    mcp(new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { authorization: "Bearer lak_synthetic", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    })).then((r) => r.json())

  it("ابزارِ پیامک برای توکنی جز Keeper بسته است و هیچ درخواستی نمی‌رود", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    state.session = { ...state.session!, tokenName: "ChatGPT MCP" }
    const reply = await call("sms_preview", { scope: "operational" })
    expect(reply.result.isError).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
