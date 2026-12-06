// منطق خالص سرور `MCP` (اتصال ChatGPT، تصمیم مالک ۲۰۲۶-۱۰-۰۱): فهرست ابزار و
// گاردِ مسیر. خودِ درخواست را `src/app/api/mcp/route.ts` با همان توکنِ `baryon`
// به مسیرهای `/api/v1` می‌فرستد، پس همهٔ گاردهای موجود (نقش، `RLS`، دورهٔ بسته،
// «فقط مدیر انسانی») بی‌تغییر اعمال می‌شوند.

export const MCP_PROTOCOL = "2025-06-18"
export const MCP_SUPPORTED_PROTOCOLS = ["2026-07-28", MCP_PROTOCOL] as const
export function negotiatedMcpVersion(requested: unknown): string {
  return MCP_SUPPORTED_PROTOCOLS.some((v) => v === requested) ? String(requested) : MCP_PROTOCOL
}
export const MCP_SERVER = { name: "vishnu-clinic", title: "Vishnu Clinic", version: "1.0.0" }
/** پاسخِ بزرگ‌تر بریده می‌شود تا یک فهرستِ بلند کلِ پنجرهٔ مدل را نگیرد */
export const MCP_MAX_TEXT = 60_000

/**
 * بسته حتی برای مالک: حساب و توکن (افشای برگشت‌ناپذیر)، ورود، خودِ `OAuth`،
 * و `SSO` دفتر. ارسال پیامک هم از این راه ممنوع است — پیامک فقط با تأیید
 * صریح انسان در خودِ برنامه می‌رود.
 */
const DENIED = /^\/(users|api-tokens|auth|oauth|office|mcp)(\/|$)/
// پیامک فقط از ابزارهای `sms_*` با پیش‌نمایش و تأیید؛ تنظیماتِ مستأجر پیکربندی است
// و دستیار عوضش نمی‌کند (تصمیم مالک ۲۰۲۶-۱۱-۰۲). صدورِ تأییدِ نوشتن هم از این راه
// نیست — آن را فقط مدیرِ انسانی با کوکی می‌سازد.
const DENIED_WRITE = /^\/(sms|campaigns|tenant-settings|mcp)(\/|$)/
const PATH = /^\/[A-Za-z0-9][A-Za-z0-9/_.-]*$/

export type McpPathCheck = { ok: true; path: string } | { ok: false; error: string }

/** `path` نسبت به `/api/v1` است، مثل `/patients` یا `/appointments/<id>` */
export function checkMcpPath(path: unknown, write: boolean): McpPathCheck {
  if (typeof path !== "string" || path.length > 300 || !PATH.test(path) || path.includes("..") || path.includes("//")) {
    return { ok: false, error: "مسیر نامعتبر است — نسبت به /api/v1 و با / شروع شود، مثل /patients" }
  }
  if (DENIED.test(path)) return { ok: false, error: "این بخش از راه اتصال بیرونی در دسترس نیست" }
  if (write && DENIED_WRITE.test(path)) {
    return { ok: false, error: "این تغییر از این راه ممنوع است — پیامک فقط با ابزارهای sms_* و تأیید صریح" }
  }
  return { ok: true, path }
}

export function mcpQuery(query: unknown): string {
  if (!query || typeof query !== "object" || Array.isArray(query)) return ""
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (["string", "number", "boolean"].includes(typeof value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ""
}

const CATALOG = `Vishnu Clinic REST API (base /api/v1). Persian UI, money in rial, dates ISO-8601 (Tehran business time).
Read (vishnu_get):
- /patients?q=&page=&pageSize= , /patients/{id} , /patients/{id}/history
- /appointments?day=YYYY-MM-DD | ?week=YYYY-MM-DD , /appointments/availability
- /visits?day=YYYY-MM-DD (visit rows with records, payments, totals) , /visits/outstanding
- /service-records?patient= , /service-records/pending , /service-records/over-price?from=&to= (over-catalog amounts; patient initials only)
- /day-summary?day=YYYY-MM-DD (includes overPrice section for Keeper)
- /recalls?week=YYYY-MM-DD , /recalls/{id}/events , /appointments/reminder-calls
- /services , /lines , /providers , /packages , /patient-packages?patient=&open=1
- /consumables , /contracts , /settlements , /shift-schedule , /tenant-settings
- /dashboard , /manager-dashboard?days=7|30|90 or ?from=&to= , /marketing-dashboard , /leads , /audit-logs
Write (vishnu_write, JSON body):
- POST /patients , PATCH /patients/{id}
- POST /appointments {patientId, providerId, startsAt, endsAt, note} (no service: services are recorded during the visit) , PATCH /appointments/{id} {status|startsAt|endsAt|providerId|note}
- POST /service-records {patientId, serviceId, providerId, lineId, performedAt, amount | patientPackageId}
- POST /payments {appointmentId|serviceRecordId, kind, method, amount}
- POST /recalls/{id}/events {kind:"call", outcome, note?, nextContactAt?} , PATCH /recalls/{id} {days|nextContactAt} , POST /recalls/{id}/resolve
- POST /appointments/{id}/reminder-call {result:"reminded"|"no_answer"}
- POST/PATCH /services , /lines , /providers , /packages , /consumables
Typed tools (patients_*, appointment_*, recall_*, payment_create, sms_*) cover common work. SMS: queue with sms_enqueue_* or campaign_queue_batch, then sms_preview, show count and cost to the owner; a human manager mints POST /sms/send-confirmations for that preview token; then sms_send with confirmationToken + confirmation + confirm:true (Vishnu Keeper token only; legacy LazyAss Keeper / GrokBot still accepted). confirm:true alone is not enough. Campaign analysis: sms_analysis_list_pending → claim → complete (same token allowlist; never sends SMS). vishnu_write never touches /sms, /campaigns or /tenant-settings.
Not available here: users, API tokens, login, tenant settings. Settlement close/reopen, contracts and cash discounts/refunds need a human manager and return 403.
Errors come back as {"error": "<Persian message>"} with the HTTP status. vishnu_write is refused on the server unless arguments.confirmation is a short-lived single-use token a human manager issued for that exact method, path and body (POST /api/v1/mcp/write-confirmations with their own cookie). A baryon token cannot mint it, and confirm:true is not confirmation. sms_send likewise needs a human stamp from POST /api/v1/sms/send-confirmations. Telegram (owner decision 2026-10-05): the paired private chat is the owner only. You may read clinic data to answer it. Anything containing patient data or people's names goes ONLY to telegram_send_report (the owner's report group), never telegram_reply. A write asked for in Telegram needs that same human confirmation token after the exact change is restated; pairing and permissions are never changed from Telegram.`

export const MCP_TOOLS = [
  {
    name: "vishnu_api_guide",
    title: "راهنمای API ویشنو",
    description: "Lists the Vishnu Clinic API endpoints and body shapes. Call this first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "vishnu_get",
    title: "خواندن از ویشنو",
    description:
      "GET a Vishnu Clinic API path (relative to /api/v1, e.g. /patients). Returns the JSON response. Contains real patient data — only fetch what the task needs.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to /api/v1, starting with /" },
        query: { type: "object", description: "Query string parameters", additionalProperties: true },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "vishnu_write",
    title: "تغییر در ویشنو",
    description:
      "POST/PATCH/PUT/DELETE a Vishnu Clinic API path (relative to /api/v1). The server rejects the call unless confirmation is a token issued by a human manager for this exact method, path and body. A baryon token cannot mint that token. confirm:true is not enough.",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["POST", "PATCH", "PUT", "DELETE"] },
        path: { type: "string", description: "Path relative to /api/v1, starting with /" },
        body: { type: "object", description: "JSON body", additionalProperties: true },
        confirmation: {
          type: "string",
          description: "Single-use token from a human manager, bound to this exact method, path and body",
        },
      },
      required: ["method", "path", "confirmation"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
] as const

export const MCP_GUIDE = CATALOG
export const MCP_WRITE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"])
