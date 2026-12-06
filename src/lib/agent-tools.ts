// فهرستِ ابزارهای دستیار (LazyAss Keeper): یک جا برای نام، شِما و نگاشت به
// `/api/v1`. عمداً خالص است؛ انتقال‌دهنده با هویت خودش اجرا می‌کند تا
// `withAuth` / `withTenant` / `RLS` / audit بی‌تغییر بمانند.

export type AgentMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE"

export type AgentRequest = {
  method: AgentMethod
  /** نسبت به `/api/v1` */
  path: string
  query?: Record<string, string>
  body?: unknown
  /** فرمِ `multipart`؛ انتقال‌دهنده `base64` را به فایل تبدیل می‌کند */
  upload?: { fields: Record<string, string>; fileBase64: string; fileName: string }
}

export type AgentTool = {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  write: boolean
  /** صف یا ارسال پیامک — فقط توکن LazyAss Keeper / GrokBot (`smsAgentTokenId`) */
  sms: boolean
  build: (args: Record<string, unknown>) => AgentRequest | { error: string }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/

class ArgError extends Error {}

const id = (args: Record<string, unknown>, key = "id"): string => {
  const value = args[key]
  if (typeof value !== "string" || !UUID.test(value)) throw new ArgError(`${key} باید شناسهٔ uuid باشد`)
  return value
}

const day = (args: Record<string, unknown>, key: string): string | undefined => {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || !DAY.test(value)) throw new ArgError(`${key} باید YYYY-MM-DD باشد`)
  return value
}

const body = (args: Record<string, unknown>): Record<string, unknown> => {
  const value = args.body
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ArgError("body باید شیء JSON باشد")
  return value as Record<string, unknown>
}

/** روزهای داده‌شده، هر کدام پس از سنجش */
const days = (args: Record<string, unknown>, keys: string[]): Record<string, string> =>
  Object.fromEntries(keys.flatMap((k) => (args[k] === undefined ? [] : [[k, day(args, k)!]])))

/** فقط مقدارهای ساده و تعریف‌شده؛ بقیه دور ریخته می‌شوند */
const query = (args: Record<string, unknown>, keys: string[]): Record<string, string> =>
  Object.fromEntries(
    keys
      .filter((k) => ["string", "number", "boolean"].includes(typeof args[k]))
      .map((k) => [k, String(args[k])]),
  )

const S = {
  id: { type: "string", description: "uuid" },
  day: { type: "string", description: "YYYY-MM-DD (Tehran)" },
  body: (shape: string) => ({ type: "object", description: `JSON body: ${shape}`, additionalProperties: true }),
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})

const read = (name: string, title: string, description: string, inputSchema: Record<string, unknown>,
  build: AgentTool["build"], sms = false): AgentTool => ({ name, title, description, inputSchema, write: false, sms, build })
const write = (name: string, title: string, description: string, inputSchema: Record<string, unknown>,
  build: AgentTool["build"]): AgentTool => ({
  name, title, description, inputSchema, write: true,
  // پیامک + تحلیل کمپین: فقط توکن Vishnu Keeper (و نام‌های قدیمی allowlist)
  sms: /^(sms|campaign)_/.test(name),
  build,
})

export const AGENT_TOOLS: AgentTool[] = [
  // --- خواندن و گزارش ---
  read("patients_search", "جست‌وجوی بیمار", "Search patients by name or phone.",
    schema({ q: { type: "string" } }),
    (a) => ({ method: "GET", path: "/patients", query: query(a, ["q"]) })),
  read("patient_get", "پروندهٔ بیمار", "One patient with their history (visits, services, payments).",
    schema({ id: S.id }, ["id"]),
    (a) => ({ method: "GET", path: `/patients/${id(a)}/history` })),
  read("appointments_list", "نوبت‌ها", "Appointments of one day or the week starting on a day.",
    schema({ day: S.day, week: S.day }),
    (a) => ({ method: "GET", path: "/appointments", query: days(a, ["day", "week"]) })),
  read("visits_day", "مراجعه‌ها و صندوقِ روز", "Visit rows of a day with service records, payments and totals.",
    schema({ day: S.day }, ["day"]),
    (a) => ({ method: "GET", path: "/visits", query: days(a, ["day"]) })),
  read("recalls_list", "فراخوان‌ها", "Recalls due in the week starting on a day.",
    schema({ week: S.day }),
    (a) => ({ method: "GET", path: "/recalls", query: days(a, ["week"]) })),
  read("management_report", "گزارش مدیریت", "Manager dashboard: revenue, services, providers. Use days=7|30|90 or from/to.",
    schema({ days: { type: "number", enum: [7, 30, 90] }, from: S.day, to: S.day }),
    (a) => ({ method: "GET", path: "/manager-dashboard", query: query(a, ["days", "from", "to"]) })),
  read("management_alerts", "هشدار مدیریت", "Open management alerts (high discounts, unreminded appointments).",
    schema({}), () => ({ method: "GET", path: "/management-alerts" })),
  read("day_summary", "خلاصهٔ روز", "Nightly-style day summary: appointments, services, payments, overdue recalls, over-price rows (initials only).",
    schema({ day: S.day }),
    (a) => ({ method: "GET", path: "/day-summary", query: query(a, ["day"]) })),
  read(
    "service_records_over_price",
    "خدمت‌های بالاتر از کاتالوگ",
    "List service records saved above catalog price in a date range. Patient initials only — no full names or phones.",
    schema({ from: S.day, to: S.day, page: { type: "number" }, pageSize: { type: "number" } }, ["from", "to"]),
    (a) => ({
      method: "GET",
      path: "/service-records/over-price",
      query: query(a, ["from", "to", "page", "pageSize"]),
    }),
  ),
  read("sms_outbox", "صف پیامک", "SMS outbox rows and their status.",
    schema({}), () => ({ method: "GET", path: "/sms/outbox" })),

  // --- تغییر داده (همه در audit با شناسهٔ توکن) ---
  write("patient_create", "ثبت بیمار", "Create a patient.",
    schema({ body: S.body("{name, phone, originLineId, ...}") }, ["body"]),
    (a) => ({ method: "POST", path: "/patients", body: body(a) })),
  write("patient_update", "ویرایش بیمار", "Edit a patient.",
    schema({ id: S.id, body: S.body("fields to change") }, ["id", "body"]),
    (a) => ({ method: "PATCH", path: `/patients/${id(a)}`, body: body(a) })),
  write("appointment_create", "ثبت نوبت", "Book an appointment. No service at booking; note is required.",
    schema({ body: S.body("{patientId, providerId, startsAt, endsAt, note}") }, ["body"]),
    (a) => ({ method: "POST", path: "/appointments", body: body(a) })),
  write("appointment_update", "ویرایش نوبت", "Change status, time, provider or note of an appointment.",
    schema({ id: S.id, body: S.body("{status|startsAt|endsAt|providerId|note}") }, ["id", "body"]),
    (a) => ({ method: "PATCH", path: `/appointments/${id(a)}`, body: body(a) })),
  write("recall_log_call", "ثبت تماس فراخوان", "Log a recall call outcome.",
    schema({ id: S.id, body: S.body('{kind:"call", outcome, note?, nextContactAt?}') }, ["id", "body"]),
    (a) => ({ method: "POST", path: `/recalls/${id(a)}/events`, body: body(a) })),
  write("recall_update", "ویرایش فراخوان", "Move a recall's next contact date.",
    schema({ id: S.id, body: S.body("{days|nextContactAt}") }, ["id", "body"]),
    (a) => ({ method: "PATCH", path: `/recalls/${id(a)}`, body: body(a) })),
  write("recall_resolve", "بستن فراخوان", "Resolve a recall.",
    schema({ id: S.id }, ["id"]),
    (a) => ({ method: "POST", path: `/recalls/${id(a)}/resolve`, body: {} })),
  write("payment_create", "ثبت پرداخت", "Record a payment row. Refunds, discounts and cash-row edits need a human manager (403).",
    schema({ body: S.body("{appointmentId|serviceRecordId, kind:\"payment\", method, amount}") }, ["body"]),
    (a) => ({ method: "POST", path: "/payments", body: body(a) })),

  // --- پیامک: صف، پیش‌نمایش، ارسال با تأییدِ صریح ---
  write("sms_enqueue_reminders", "صف یادآوری نوبت", "Queue reminder SMS for appointments of a day (default tomorrow). Does not send.",
    schema({ day: S.day }),
    (a) => ({ method: "POST", path: "/sms/enqueue-reminders", query: days(a, ["day"]), body: {} })),
  write("sms_enqueue_recalls", "صف پیامک فراخوان", "Queue recall SMS due within N days. Does not send.",
    schema({ days: { type: "number", minimum: 0, maximum: 60 } }),
    (a) => ({ method: "POST", path: "/sms/enqueue-recalls", query: query(a, ["days"]), body: {} })),
  write("campaign_queue_batch", "صف پیامک کمپین", "Queue a campaign SMS batch. Does not send.",
    schema({ id: S.id, body: S.body("{body, line, count?, audience?, phones?}") }, ["id", "body"]),
    (a) => ({ method: "POST", path: `/campaigns/${id(a)}/queue-batch`, body: body(a) })),
  write("sms_preview", "پیش‌نمایش ارسال پیامک", "Preview queued SMS: returns count, cost and a confirmationToken valid 5 minutes. Show count and cost to the owner; they must mint a human approval via POST /sms/send-confirmations before sms_send.",
    schema({ scope: { type: "string", enum: ["operational", "campaign"] }, campaignId: S.id }, ["scope"]),
    (a) => ({ method: "POST", path: "/sms/preview",
      body: { scope: a.scope, mode: "queued", ...(a.campaignId === undefined ? {} : { campaignId: id(a, "campaignId") }) } })),
  write("sms_send", "ارسال پیامک", "Send exactly the SMS rows of a preview. Needs the preview confirmationToken, a human manager confirmation from POST /sms/send-confirmations, and confirm:true. confirm:true alone is not enough; a baryon token cannot mint the human stamp.",
    schema({
      confirmationToken: { type: "string" },
      confirmation: { type: "string", description: "Human manager stamp from POST /api/v1/sms/send-confirmations" },
      confirm: { type: "boolean", const: true },
    }, ["confirmationToken", "confirmation", "confirm"]),
    (a) => {
      if (a.confirm !== true) return { error: "ارسال فقط با confirm:true پس از تأیید مالک" }
      if (typeof a.confirmationToken !== "string" || !a.confirmationToken) return { error: "confirmationToken لازم است" }
      if (typeof a.confirmation !== "string" || !a.confirmation) {
        return { error: "مهر مدیر انسانی (confirmation) لازم است — POST /sms/send-confirmations" }
      }
      return {
        method: "POST",
        path: "/sms/send-queued",
        body: { confirmationToken: a.confirmationToken, confirmation: a.confirmation },
      }
    }),

  // --- تحلیل کمپین (صف UI → claim/complete؛ پیامک نمی‌فرستد؛ همان allowlist توکن) ---
  read("sms_analysis_list_pending", "کارهای تحلیل باز", "List open SMS campaign analysis jobs (pending/claimed). Does not send SMS.",
    schema({}),
    () => ({ method: "GET", path: "/sms-analysis-jobs" }),
    true),
  write("sms_analysis_claim", "گرفتن کار تحلیل", "Claim one analysis job by id. Claimed jobs expire back to pending after 15 minutes. Does not send SMS.",
    schema({ id: S.id }, ["id"]),
    (a) => ({ method: "POST", path: `/sms-analysis-jobs/${id(a)}/claim`, body: {} })),
  write("sms_analysis_complete", "تکمیل تحلیل کمپین", "Complete a claimed analysis job with analysisText. Stores audited text on the campaign. Does not send SMS.",
    schema({ id: S.id, analysisText: { type: "string", description: "Persian analysis for the owner" } }, ["id", "analysisText"]),
    (a) => {
      if (typeof a.analysisText !== "string" || !a.analysisText.trim()) return { error: "analysisText لازم است" }
      return { method: "POST", path: `/sms-analysis-jobs/${id(a)}/complete`, body: { analysisText: a.analysisText } }
    }),
]

export const agentTool = (name: unknown) => AGENT_TOOLS.find((t) => t.name === name)

/** خطای آرگومان پیامِ فارسی می‌شود؛ بقیه بالا می‌رود */
export function buildAgentRequest(tool: AgentTool, args: unknown): AgentRequest | { error: string } {
  const safe = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {}
  try {
    return tool.build(safe)
  } catch (error) {
    if (error instanceof ArgError) return { error: error.message }
    throw error
  }
}
