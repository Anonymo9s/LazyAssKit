// سرور `MCP` (Streamable HTTP، بی‌حالت، پاسخِ `JSON`) برای اتصال ChatGPT.
//
// احراز: همان توکنِ `baryon` که `/api/oauth/token` صادر کرده. هر ابزار فقط یک
// درخواست به `/api/v1` با **همان توکن** می‌فرستد. گاردهای خودِ مسیرها مرجع
// نهایی‌اند. `vishnu_write` علاوه بر آن تأییدِ امضاشدهٔ مدیرِ انسانی می‌خواهد
// و توکنِ `baryon` آن تأیید را صادر نمی‌کند.
import { NextResponse } from "next/server"
import { baryonSession, type BaryonSession } from "@/lib/baryon-auth"
import { ZodError } from "zod"
import { confirmPairing, listTelegramMessages, queueTelegramReply, sendReport, readTelegram, relayEventDefinitions, subscribeRelay, unsubscribeRelay } from "@/lib/telegram-relay-store"
import { relayEnabled, RelayError, TELEGRAM_TOOLS } from "@/lib/telegram-relay"
import { withTenant } from "@/db"
import { logAudit } from "@/lib/audit"
import {
  MCP_GUIDE,
  MCP_MAX_TEXT,
  MCP_PROTOCOL,
  MCP_SUPPORTED_PROTOCOLS,
  negotiatedMcpVersion,
  MCP_SERVER,
  MCP_TOOLS,
  MCP_WRITE_METHODS,
  checkMcpPath,
  mcpQuery,
} from "@/lib/mcp"
import {
  confirmationMatchesWrite,
  consumeMcpWriteGrant,
  normalizeMcpWriteBody,
  verifyMcpWriteConfirmation,
} from "@/lib/mcp-write-confirm"
import { publicOrigin } from "@/lib/oauth"
import { agentTool, buildAgentRequest, AGENT_TOOLS, type AgentRequest } from "@/lib/agent-tools"
import { runAsToken, smsAgentTokenId } from "@/lib/token-context"

const AGENT_MCP_TOOLS = AGENT_TOOLS.map((t) => ({
  name: t.name,
  title: t.title,
  description: t.description,
  inputSchema: t.inputSchema,
  annotations: t.write ? { readOnlyHint: false, destructiveHint: true } : { readOnlyHint: true },
}))

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

const text = (value: string, isError = false) => ({ content: [{ type: "text", text: value }], isError })

function unauthorized(request: Request) {
  const response = NextResponse.json({ error: "unauthorized" }, { status: 401 })
  response.headers.set(
    "WWW-Authenticate",
    `Bearer resource_metadata="${publicOrigin(request)}/.well-known/oauth-protected-resource"`,
  )
  response.headers.set("Cache-Control", "no-store")
  return response
}

/** فراخوانِ داخلی به خودِ برنامه — از شبکهٔ عمومی رد نمی‌شود */
async function callApi(request: Request, method: string, path: string, query: string, body: unknown) {
  const base = `http://127.0.0.1:${process.env.PORT ?? 3000}`
  const form = body instanceof FormData
  const response = await fetch(`${base}/api/v1${path}${query}`, {
    method,
    headers: {
      authorization: request.headers.get("authorization") ?? "",
      // `FormData` مرزِ `multipart` را خودش می‌گذارد
      ...(body === undefined || form ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    cache: "no-store",
  })
  const raw = await response.text()
  const clipped = raw.length > MCP_MAX_TEXT ? `${raw.slice(0, MCP_MAX_TEXT)}\n…[truncated ${raw.length - MCP_MAX_TEXT} chars — narrow the query]` : raw
  return text(`HTTP ${response.status}\n${clipped}`, !response.ok)
}

/** ابزارِ فهرستِ `agent-tools`؛ مسیرش ثابت است و از `checkMcpPath` نمی‌گذرد */
function callAgentTool(request: Request, req: AgentRequest) {
  const query = mcpQuery(req.query)
  if (!req.upload) return callApi(request, req.method, req.path, query, req.body)
  const bytes = Buffer.from(req.upload.fileBase64, "base64")
  if (bytes.byteLength === 0) return text("تصویر base64 نامعتبر یا خالی است", true)
  const form = new FormData()
  for (const [key, value] of Object.entries(req.upload.fields)) form.set(key, value)
  form.set("file", new Blob([bytes]), req.upload.fileName)
  return callApi(request, req.method, req.path, query, form)
}

async function callTool(request: Request, params: Record<string, unknown> | undefined, session: BaryonSession) {
  const name = params?.name
  const args = (params?.arguments ?? {}) as Record<string, unknown>
  const principal = { tid: session.tid, tokenId: session.tokenId }
  if (relayEnabled()) {
    if (name === "telegram_confirm_pairing") return text(JSON.stringify(await confirmPairing(principal, args)))
    if (name === "telegram_list_messages") return text(JSON.stringify(await listTelegramMessages(principal)))
    // شناسهٔ صفر = «پیام‌های بی‌پاسخ» (۲۰۲۶-۱۰-۰۶): Dots فهرست ابزارِ کش‌شدهٔ قدیمی
    // را نگه می‌دارد و `telegram_list_messages` را نمی‌بیند، ولی این ابزار را دارد
    if (name === "telegram_read_message" && args.messageId === "00000000-0000-0000-0000-000000000000")
      return text(JSON.stringify(await listTelegramMessages(principal)))
    if (name === "telegram_read_message") return text(JSON.stringify(await readTelegram(principal, args)))
    if (name === "telegram_reply") return text(JSON.stringify(await queueTelegramReply(principal, args)))
    if (name === "telegram_send_report") return text(JSON.stringify(await sendReport(principal, args)))
  }
  const agent = agentTool(name)
  if (agent) {
    if (agent.sms && !smsAgentTokenId()) return text("ابزارهای پیامک و تحلیل فقط برای توکن Vishnu Keeper باز است", true)
    const built = buildAgentRequest(agent, args)
    return "error" in built ? text(built.error, true) : callAgentTool(request, built)
  }
  if (name === "vishnu_api_guide") return text(MCP_GUIDE)
  if (name === "vishnu_get") {
    const checked = checkMcpPath(args.path, false)
    if (!checked.ok) return text(checked.error, true)
    return callApi(request, "GET", checked.path, mcpQuery(args.query), undefined)
  }
  if (name === "vishnu_write") {
    const method = String(args.method ?? "").toUpperCase()
    if (!MCP_WRITE_METHODS.has(method)) return text("method باید POST، PATCH، PUT یا DELETE باشد", true)
    const checked = checkMcpPath(args.path, true)
    if (!checked.ok) return text(checked.error, true)
    const normalized = normalizeMcpWriteBody(method, args.body)
    if (!normalized.ok) return text(normalized.error, true)
    const verified = verifyMcpWriteConfirmation(typeof args.confirmation === "string" ? args.confirmation : undefined)
    if (!verified.ok || !confirmationMatchesWrite(verified.payload, {
      tid: session.tid,
      method,
      path: checked.path,
      body: normalized.body,
    })) {
      return text("این نوشتن تأیید مدیر انسانی ندارد", true)
    }
    const fresh = await consumeMcpWriteGrant(session.tid, verified.payload)
    if (!fresh) return text("این تأیید قبلاً استفاده شده است", true)
    return callApi(request, method, checked.path, "", normalized.body)
  }
  return null
}

async function handle(request: Request, rpc: RpcRequest, session: BaryonSession) {
  if (!rpc || typeof rpc !== "object" || Array.isArray(rpc) || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string"
    || rpc.id !== undefined && rpc.id !== null && typeof rpc.id !== "string" && typeof rpc.id !== "number") {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }
  }
  const id = rpc.id ?? null
  const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value })
  const error = (code: number, message: string, data?: unknown) => ({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } })
  // اعلان‌ها (`id` ندارند) پاسخ نمی‌گیرند
  if (rpc.id === undefined) return null
  switch (rpc.method) {
    case "initialize":
      return result({
        protocolVersion: negotiatedMcpVersion(rpc.params?.protocolVersion ?? MCP_PROTOCOL),
        capabilities: { tools: { listChanged: false }, ...(relayEnabled() ? { events: {} } : {}) },
        serverInfo: MCP_SERVER,
        instructions:
          "Vishnu Clinic management system (Persian). Call vishnu_api_guide first. Fetch only what the HUMAN OWNER requests. vishnu_write is rejected unless it carries a confirmation token that a human manager issued on the server for that exact method, path and body. A model reply is not that token. Telegram (owner decision 2026-10-05): the paired private chat is the owner; subscribe to telegram.message.created, read each message with telegram_read_message and answer it with telegram_reply (no patient data there) or telegram_send_report (report group, patient data allowed). Writes asked in Telegram need that same human confirmation token; never change pairing or permissions from Telegram.",
      })
    case "server/discover":
      return result({ resultType: "complete", supportedVersions: MCP_SUPPORTED_PROTOCOLS,
        capabilities: { tools: {}, ...(relayEnabled() ? { events: {} } : {}) } })
    case "ping":
      return result({})
    case "tools/list":
      return result({ tools: [...MCP_TOOLS, ...AGENT_MCP_TOOLS, ...(relayEnabled() ? TELEGRAM_TOOLS : [])] })
    case "tools/call": {
      const out = await callTool(request, rpc.params, session).catch((e: unknown) => text(e instanceof RelayError ? e.reason : e instanceof ZodError ? "invalid arguments" : "internal error", true))
      return out ? result(out) : error(-32602, "unknown tool")
    }
    case "events/list":
    case "events/subscribe":
    case "events/unsubscribe": {
      if (!relayEnabled()) return error(-32601, "method not found")
      const p = { tid: session.tid, tokenId: session.tokenId }
      // ردپای تلاشِ اشتراک (۲۰۲۶-۱۰-۰۶): دامنهٔ callbackِ ChatGPT در هیچ مستندی نیست،
      // پس فقط hostname و نتیجه در حسابرسی می‌نشیند تا `MCP_EVENTS_CALLBACK_HOSTS` از آن پر شود
      const trace = (reason: string, issues?: unknown) => {
        if (rpc.method === "events/list") return
        let host: string | null = null
        try { host = new URL(String((rpc.params as { delivery?: { url?: unknown } } | undefined)?.delivery?.url)).hostname } catch {}
        return withTenant(p.tid, (tx) => logAudit(tx, { tid: p.tid, uid: null }, { action: rpc.method === "events/subscribe" ? "subscribe" : "unsubscribe",
          entity: "mcp_events", diff: { host, reason, ...(issues ? { issues } : {}) } })).catch(() => {})
      }
      try {
        if (rpc.method === "events/list") return result({ events: await relayEventDefinitions(p) })
        if (rpc.method === "events/subscribe") {
          const out = await subscribeRelay(p, rpc.params)
          await trace("ok")
          return result(out)
        }
        return result(await unsubscribeRelay(p, rpc.params))
      } catch (e) {
        // فقط مسیر و کدِ خطای اعتبارسنجی، نه مقدار (secret و url بیرون می‌مانند)
        await trace(e instanceof RelayError ? e.reason : e instanceof ZodError ? "invalid_arguments" : "internal_error",
          e instanceof ZodError ? e.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), code: i.code, ...("keys" in i ? { keys: i.keys } : {}) })) : undefined)
        if (e instanceof ZodError) return error(-32602, "invalid arguments")
        if (e instanceof RelayError) return error(rpc.method === "events/subscribe" && e.status === 400 ? -32015 : -32001,
          rpc.method === "events/subscribe" && e.status === 400 ? "CallbackEndpointError" : "relay unavailable", { reason: e.reason })
        return error(-32603, "internal error")
      }
    }
    default:
      return error(-32601, "method not found")
  }
}

export async function POST(request: Request) {
  const auth = await baryonSession(request, ["baryon"])
  if (!auth) return unauthorized(request)
  if (auth.error) return auth.error.status === 401 ? unauthorized(request) : auth.error

  const payload = (await request.json().catch(() => null)) as RpcRequest | RpcRequest[] | null
  if (!payload) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, { status: 400 })
  }
  const headers = { "Cache-Control": "no-store, private" }
  if (Array.isArray(payload)) {
    if (payload.length > 20) return NextResponse.json({ error: "batch too large" }, { status: 400 })
    const replies = []
    // به‌ترتیب، نه موازی: دو نوشتنِ یک دسته نباید از هم جلو بزنند
    for (const rpc of payload) {
      const reply = await runAsToken({ id: auth.session.tokenId, name: auth.session.tokenName }, () => handle(request, rpc, auth.session))
      if (reply) replies.push(reply)
    }
    return replies.length ? NextResponse.json(replies, { headers }) : new Response(null, { status: 202, headers })
  }
  const reply = await runAsToken({ id: auth.session.tokenId, name: auth.session.tokenName }, () => handle(request, payload, auth.session))
  return reply ? NextResponse.json(reply, { headers }) : new Response(null, { status: 202, headers })
}

/** جریانِ `SSE` سمتِ سرور نداریم — طبق مشخصات `405` */
export function GET(request: Request) {
  const hasToken = Boolean(request.headers.get("authorization"))
  return hasToken ? new Response(null, { status: 405, headers: { Allow: "POST" } }) : unauthorized(request)
}
