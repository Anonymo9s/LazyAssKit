import { and, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"

import { schema } from "@/db"
import { normalizePhone, toLatinDigits } from "@/lib/digits"
import type { RecallSmsStatus } from "@/lib/recall-sms-badge"
import { ownerScope } from "@/lib/scope"
import type { SessionPayload } from "@/lib/session"

const recalls = schema.recalls
const patients = schema.patients
const records = schema.serviceRecords
const services = schema.serviceCatalog
const lines = schema.serviceLines

export type { RecallSmsStatus } from "@/lib/recall-sms-badge"

/**
 * Latest sms_outbox row for a recall (by created_at, then id) — correlated
 * subquery / lateral equivalent so the list stays one round-trip.
 */
export function recallLatestSmsFields() {
  return {
    smsStatus: sql<RecallSmsStatus | null>`(
      select o.status
      from sms_outbox o
      where o.recall_id = ${recalls.id}
      order by o.created_at desc, o.id desc
      limit 1
    )`,
    smsSentAt: sql<Date | null>`(
      select case when o.status = 'sent' then o.sent_at else null end
      from sms_outbox o
      where o.recall_id = ${recalls.id}
      order by o.created_at desc, o.id desc
      limit 1
    )`,
  }
}

const RECALL_KINDS = ["touch_up", "repeat", "rebook"] as const
const RECALL_STATES = ["open", "snoozed", "booked", "dismissed"] as const
const uuid = z.uuid()

export const UNASSIGNED_RECALL_FILTER = "unassigned"
export const RECALL_QUERY_MAX_LENGTH = 64

export type RecallListFilters = {
  q?: string
  kind?: (typeof RECALL_KINDS)[number]
  state?: (typeof RECALL_STATES)[number]
  /** When true and `state` is unset, weekly list includes booked/dismissed. */
  includeClosed?: boolean
  ownerLineId?: string
  serviceId?: string
  assigneeId?: string | typeof UNASSIGNED_RECALL_FILTER
}

export type RecallListFiltersResult =
  | { success: true; data: RecallListFilters }
  | { success: false; error: string }

function optionalParam(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim()
  return value || undefined
}

/**
 * فیلترهای GET پیگیری. جست‌وجوی سفید بعد از trim یعنی «بدون فیلتر جست‌وجو»؛
 * wildcardهای کاربر هرگز به الگوی SQL تبدیل نمی‌شوند.
 */
export function parseRecallListFilters(params: URLSearchParams): RecallListFiltersResult {
  const q = optionalParam(params, "q")
  if (q && q.length > RECALL_QUERY_MAX_LENGTH) {
    return { success: false, error: `جست‌وجو حداکثر ${RECALL_QUERY_MAX_LENGTH} نویسه است` }
  }

  const kind = optionalParam(params, "kind")
  if (kind && !RECALL_KINDS.includes(kind as (typeof RECALL_KINDS)[number])) {
    return { success: false, error: "نوع پیگیری نامعتبر است" }
  }

  const state = optionalParam(params, "state")
  if (state && !RECALL_STATES.includes(state as (typeof RECALL_STATES)[number])) {
    return { success: false, error: "وضعیت پیگیری نامعتبر است" }
  }

  const includeClosedRaw = optionalParam(params, "includeClosed")
  let includeClosed: boolean | undefined
  if (includeClosedRaw !== undefined) {
    if (includeClosedRaw === "1" || includeClosedRaw === "true") {
      includeClosed = true
    } else if (includeClosedRaw === "0" || includeClosedRaw === "false") {
      includeClosed = false
    } else {
      return { success: false, error: "پارامتر includeClosed نامعتبر است" }
    }
  }

  const ownerLineId = optionalParam(params, "ownerLineId")
  if (ownerLineId && !uuid.safeParse(ownerLineId).success) {
    return { success: false, error: "لاین مالک پرونده نامعتبر است" }
  }

  const serviceId = optionalParam(params, "serviceId")
  if (serviceId && !uuid.safeParse(serviceId).success) {
    return { success: false, error: "خدمت نامعتبر است" }
  }

  const assigneeId = optionalParam(params, "assigneeId")
  if (
    assigneeId &&
    assigneeId !== UNASSIGNED_RECALL_FILTER &&
    !uuid.safeParse(assigneeId).success
  ) {
    return { success: false, error: "مسئول پیگیری نامعتبر است" }
  }

  return {
    success: true,
    data: {
      q,
      kind: kind as RecallListFilters["kind"],
      state: state as RecallListFilters["state"],
      includeClosed,
      ownerLineId,
      serviceId,
      assigneeId,
    },
  }
}

/** PostgreSQL LIKE: بک‌اسلش، درصد و زیرخط باید همگی literal بمانند. */
export function escapeRecallLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

export function recallSearchPatterns(q: string) {
  const phone = normalizePhone(q)
  return {
    text: `%${escapeRecallLike(q)}%`,
    code: `%${escapeRecallLike(toLatinDigits(q))}%`,
    phone: phone ? `%${escapeRecallLike(phone)}%` : null,
  }
}

/**
 * Hide clinic/secretary follow-up rows for ownsClients own-line work.
 *
 * Hidden when the patient's origin line owns clients AND the linked
 * service_record is on that same line. Other-line services for the same
 * patient stay visible. Rebooks without a service_record cannot be attributed
 * here; generation already suppresses new same-line rebooks.
 *
 * Self-contained NOT EXISTS — callers need not join service_records.
 */
export function clinicOwnsClientsOwnLineHidden(): SQL {
  return sql`not exists (
    select 1
    from ${records} as own_sr
    inner join ${lines} as own_line
      on own_line.id = ${patients.originLineId}
     and own_line.tenant_id = ${patients.tenantId}
     and own_line.owns_clients = true
    where own_sr.id = ${recalls.serviceRecordId}
      and own_sr.line_id = ${patients.originLineId}
  )`
}

/**
 * این عبارت عیناً در ردیف‌ها و count هر دو پنجره استفاده می‌شود. tenant را
 * `withTenant`/RLS می‌بندد و `ownerScope` دید نقش line را به لاین خودش محدود
 * می‌کند. استخر مشترک (`origin_line_id` خالی) برای این نقش بسته است.
 * مشتری ownsClients روی خدمتِ همان لاین از میز پیگیری کلینیک حذف می‌شود.
 */
export function recallListFilterWhere(
  filters: RecallListFilters,
  session: Pick<SessionPayload, "role" | "lineId">,
): SQL | undefined {
  const search = filters.q
    ? (() => {
        const pattern = recallSearchPatterns(filters.q)
        return or(
          ilike(patients.name, pattern.text),
          ilike(patients.code, pattern.code),
          pattern.phone ? ilike(patients.phone, pattern.phone) : undefined,
        )
      })()
    : undefined

  return and(
    ownerScope(session, patients.originLineId),
    clinicOwnsClientsOwnLineHidden(),
    filters.kind ? eq(recalls.kind, filters.kind) : undefined,
    filters.state ? eq(recalls.state, filters.state) : undefined,
    filters.ownerLineId ? eq(patients.originLineId, filters.ownerLineId) : undefined,
    filters.serviceId ? eq(services.id, filters.serviceId) : undefined,
    filters.assigneeId === UNASSIGNED_RECALL_FILTER
      ? isNull(recalls.assigneeId)
      : filters.assigneeId
        ? eq(recalls.assigneeId, filters.assigneeId)
        : undefined,
    search,
  )
}
