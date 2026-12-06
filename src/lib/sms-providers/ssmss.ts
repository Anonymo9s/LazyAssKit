import type {
  BulkResult,
  InboundMessage,
  SmsDeliveryStatus,
  SmsProvider,
  SmsSendResult,
} from "./types"

const SSMSS_BASE = "https://ssmss.ir/webservice/rest"

/**
 * SSMSS delivery codes from https://ssmss.ir/webservice (REST/SOAP tables).
 * Outbox `sent` still means provider *accept* only — these labels are for
 * optional `sms_deliver` probes; nothing stores DLR on outbox today.
 */
const DELIVERY_LABELS: Record<number, string> = {
  [-1]: "not_found_maybe_archived",
  0: "no_status",
  1: "delivered",
  2: "undelivered",
  3: "not_sent_to_telecom",
  4: "sent_to_telecom",
  5: "telecom_blacklist",
  8: "sent_to_operator",
  9: "refunded_traffic",
  10: "send_queue",
  11: "spam",
  12: "expired",
  13: "no_route",
  14: "rejected",
  16: "not_reached_telecom",
  17: "no_dlr_status",
}

type SsmssEnvelope = {
  result?: boolean
  error?: string
  [key: string]: unknown
}

function formBody(fields: Record<string, string | number | undefined>): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    params.set(key, String(value))
  }
  return params
}

async function ssmssPost(
  method: string,
  apiKey: string,
  fields: Record<string, string | number | undefined>,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: SsmssEnvelope | null }> {
  const body = formBody({ api_key: apiKey, ...fields })
  const r = await fetch(`${SSMSS_BASE}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = (await r.json().catch(() => null)) as SsmssEnvelope | null
  return { ok: r.ok, status: r.status, data }
}

function pickNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return null
}

/** Walk a JSON-ish tree for the first finite number under common credit keys. */
function findCredit(node: unknown, depth = 0): number | null {
  if (depth > 6 || node == null) return null
  if (typeof node === "number" || typeof node === "string") return pickNumber(node)
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findCredit(item, depth + 1)
      if (hit != null) return hit
    }
    return null
  }
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>
    for (const key of ["credit", "remaincredit", "remain_credit", "balance", "inventory"]) {
      if (key in obj) {
        const hit = findCredit(obj[key], depth + 1)
        if (hit != null) return hit
      }
    }
    for (const value of Object.values(obj)) {
      const hit = findCredit(value, depth + 1)
      if (hit != null) return hit
    }
  }
  return null
}

/** Collect line/sender numbers from user_info without assuming a fixed shape. */
function findLines(node: unknown, depth = 0): string[] {
  if (depth > 6 || node == null) return []
  if (typeof node === "string" || typeof node === "number") {
    const s = String(node).trim()
    return /^\d{4,20}$/.test(s) ? [s] : []
  }
  if (Array.isArray(node)) return node.flatMap((item) => findLines(item, depth + 1))
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>
    const preferredKeys = ["numbers", "lines", "sender_numbers", "sendernumbers", "user_numbers"]
    const out: string[] = []
    for (const key of preferredKeys) {
      if (key in obj) out.push(...findLines(obj[key], depth + 1))
    }
    if (out.length) return [...new Set(out)]
    for (const [key, value] of Object.entries(obj)) {
      if (/number|line|sender/i.test(key)) out.push(...findLines(value, depth + 1))
    }
    return [...new Set(out)]
  }
  return []
}

function extractSendIds(data: SsmssEnvelope | null): string[] {
  if (!data) return []
  for (const key of ["list", "ids", "smsid", "smsids", "data", "messages"]) {
    const value = data[key]
    if (Array.isArray(value)) {
      return value.map((item) => {
        if (item == null) return ""
        if (typeof item === "object" && item !== null) {
          const row = item as Record<string, unknown>
          const id = row.smsid ?? row.id ?? row.messageid ?? row.message_id
          return id == null ? "" : String(id)
        }
        return String(item)
      }).filter(Boolean)
    }
    if (typeof value === "number" || typeof value === "string") return [String(value)]
  }
  return []
}

/**
 * ssmss.ir REST adapter.
 *
 * Auth: form field `api_key` on every call. Send: `sms_send`. Health/lines/credit:
 * `user_info` only (never `sms_send`). Delivery: `sms_deliver_online` then
 * `sms_deliver` (no archive params for current table). Inbound pull is not
 * wired (URL forward deferred).
 */

function deliveryLabel(status: number | null): string {
  if (status == null) return "unknown"
  return DELIVERY_LABELS[status] ?? `status:${status}`
}

/** Parse ssmss delivery `list`: array of rows/scalars or id→status object map. */
function parseDeliveryList(
  list: unknown,
  smsIds: string[],
): SmsDeliveryStatus[] | null {
  if (list == null) return null

  if (Array.isArray(list)) {
    if (list.length === 0) return null
    return list.map((item, index) => {
      if (item == null || typeof item !== "object") {
        const status = pickNumber(item)
        return {
          smsId: smsIds[index] ?? String(index),
          status,
          label: deliveryLabel(status),
        }
      }
      const row = item as Record<string, unknown>
      const status = pickNumber(row.status ?? row.stat ?? row.deliverystatus ?? row.state)
      const smsId = String(row.smsid ?? row.id ?? smsIds[index] ?? index)
      return { smsId, status, label: deliveryLabel(status) }
    })
  }

  if (typeof list === "object") {
    const entries = Object.entries(list as Record<string, unknown>)
    if (entries.length === 0) return null
    return entries.map(([smsId, value]) => {
      const status = pickNumber(value)
      return { smsId, status, label: deliveryLabel(status) }
    })
  }

  return null
}

async function postDelivery(
  method: "sms_deliver_online" | "sms_deliver",
  apiKey: string,
  dargah: string,
  smsIds: string[],
): Promise<SmsDeliveryStatus[] | null> {
  // Omit archive_year/month: docs use Jalali archive only after current-table -1.
  // Gregorian values return HTML "Query error" and break JSON parse.
  const body = formBody({ api_key: apiKey, dargah })
  for (const id of smsIds) body.append("smsid[]", id)
  const r = await fetch(`${SSMSS_BASE}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(15_000),
  })
  const data = (await r.json().catch(() => null)) as SsmssEnvelope | null
  if (!data || data.result === false) return null
  const list = data.list ?? data.data ?? data.smsids ?? null
  return parseDeliveryList(list, smsIds)
}

export function createSsmssProvider(env: {
  apiKey: string
  sender: string
  dargah?: string | null
}): SmsProvider {
  const { apiKey, sender: defaultSender } = env
  const dargah = env.dargah || process.env.SSMSS_DARGAH || "9992100"

  return {
    id: "ssmss",
    configured: () => Boolean(apiKey && defaultSender),

    async send(to, body, line): Promise<SmsSendResult> {
      const sender = line || defaultSender
      try {
        const { ok, status, data } = await ssmssPost(
          "sms_send",
          apiKey,
          {
            receiver_number: to,
            sender_number: sender,
            note_arr: body,
            // Official docs: date=0 → send now; onlysend=ok → delayed (~30s+);
            // onlysend=no → immediate path (verification-like). flash/show_faktor are ok|no.
            date: 0,
            request_uniqueid: 0,
            flash: "no",
            onlysend: "no",
            show_faktor: "no",
          },
          15_000,
        )
        if (data?.result === true) {
          const ids = extractSendIds(data)
          return { ok: true, providerMessageId: ids[0] ?? null }
        }
        return { ok: false, error: data?.error ?? `HTTP ${status}${ok ? "" : ""}` }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "خطای شبکه" }
      }
    },

    async sendBulk(mobiles, body, line): Promise<BulkResult> {
      const ids: (string | null)[] = []
      for (const mobile of mobiles) {
        const result = await this.send(mobile, body, line)
        if (!result.ok) return { ok: false, error: result.error }
        ids.push(result.providerMessageId)
      }
      return { ok: true, ids }
    },

    async fetchLines(): Promise<string[] | null> {
      try {
        const { data } = await ssmssPost("user_info", apiKey, {}, 10_000)
        if (!data || data.result === false) return null
        // Log structure keys only — never credit/phone values.
        console.info("ssmss user_info keys", Object.keys(data))
        const lines = findLines(data)
        return lines.length ? lines : null
      } catch {
        return null
      }
    },

    async fetchCredit(): Promise<number | null> {
      try {
        const { data } = await ssmssPost("user_info", apiKey, {}, 10_000)
        if (!data || data.result === false) return null
        console.info("ssmss user_info keys", Object.keys(data))
        return findCredit(data)
      } catch {
        return null
      }
    },

    async fetchInbound(): Promise<InboundMessage[] | null> {
      // Inbound URL forward not in scope for this cutover.
      return null
    },

    async fetchDelivery(smsIds: string[]): Promise<SmsDeliveryStatus[] | null> {
      if (smsIds.length === 0) return []
      // Live operator status first; sms_deliver is ~30m cached per docs.
      try {
        const online = await postDelivery("sms_deliver_online", apiKey, dargah, smsIds)
        if (online != null) return online
      } catch {
        // Fall through to cached delivery on timeout/network errors.
      }
      try {
        return await postDelivery("sms_deliver", apiKey, dargah, smsIds)
      } catch {
        return null
      }
    },
  }
}
