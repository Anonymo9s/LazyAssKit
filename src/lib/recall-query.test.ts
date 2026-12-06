import { describe, expect, it } from "vitest"

import {
  clinicOwnsClientsOwnLineHidden,
  escapeRecallLike,
  parseRecallListFilters,
  recallListFilterWhere,
  recallSearchPatterns,
  UNASSIGNED_RECALL_FILTER,
} from "./recall-query"

const LINE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const SERVICE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const ASSIGNEE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

describe("parseRecallListFilters", () => {
  it("فیلترهای معتبر را trim و نگه می‌دارد", () => {
    const result = parseRecallListFilters(
      new URLSearchParams({
        q: "  سارا  ",
        kind: "touch_up",
        state: "snoozed",
        ownerLineId: LINE_ID,
        serviceId: SERVICE_ID,
        assigneeId: ASSIGNEE_ID,
      }),
    )
    expect(result).toEqual({
      success: true,
      data: {
        q: "سارا",
        kind: "touch_up",
        state: "snoozed",
        includeClosed: undefined,
        ownerLineId: LINE_ID,
        serviceId: SERVICE_ID,
        assigneeId: ASSIGNEE_ID,
      },
    })
  })

  it("جست‌وجوی سفید را نبود فیلتر می‌داند و unassigned را می‌پذیرد", () => {
    expect(parseRecallListFilters(new URLSearchParams({ q: "   " }))).toEqual({
      success: true,
      data: {
        q: undefined,
        kind: undefined,
        state: undefined,
        includeClosed: undefined,
        ownerLineId: undefined,
        serviceId: undefined,
        assigneeId: undefined,
      },
    })
    expect(
      parseRecallListFilters(
        new URLSearchParams({ assigneeId: UNASSIGNED_RECALL_FILTER }),
      ),
    ).toMatchObject({ success: true, data: { assigneeId: UNASSIGNED_RECALL_FILTER } })
  })

  it("includeClosed را برای بررسی هفتگی می‌پذیرد", () => {
    expect(parseRecallListFilters(new URLSearchParams({ includeClosed: "1" }))).toMatchObject({
      success: true,
      data: { includeClosed: true },
    })
    expect(parseRecallListFilters(new URLSearchParams({ includeClosed: "true" }))).toMatchObject({
      success: true,
      data: { includeClosed: true },
    })
    expect(parseRecallListFilters(new URLSearchParams({ includeClosed: "0" }))).toMatchObject({
      success: true,
      data: { includeClosed: false },
    })
    expect(parseRecallListFilters(new URLSearchParams({ includeClosed: "maybe" })).success).toBe(
      false,
    )
  })

  it.each([
    ["kind", "other"],
    ["state", "pending"],
    ["ownerLineId", "not-a-uuid"],
    ["serviceId", "not-a-uuid"],
    ["assigneeId", "someone"],
  ])("پارامتر نامعتبر %s را رد می‌کند", (name, value) => {
    expect(parseRecallListFilters(new URLSearchParams({ [name]: value })).success).toBe(false)
  })

  it("جست‌وجوی بیش از سقف را رد می‌کند", () => {
    expect(parseRecallListFilters(new URLSearchParams({ q: "الف".repeat(65) })).success).toBe(false)
  })
})

describe("recall search", () => {
  it("ارقام فارسی و عربی را برای تلفن لاتین می‌کند", () => {
    expect(recallSearchPatterns("۰۹۱۲-٣٤٥ ۶۷۸۹").phone).toBe("%09123456789%")
  })

  it("wildcardها و بک‌اسلش را literal می‌کند", () => {
    expect(escapeRecallLike(String.raw`50%_off\today`)).toBe(String.raw`50\%\_off\\today`)
    expect(recallSearchPatterns("%_").text).toBe(String.raw`%\%\_%`)
  })
})

/** Collect string chunks from a drizzle SQL tree (no DB). */
function sqlText(node: unknown): string {
  const out: string[] = []
  const walk = (value: unknown) => {
    if (value == null) return
    if (typeof value === "string") {
      out.push(value)
      return
    }
    if (Array.isArray(value)) {
      value.forEach(walk)
      return
    }
    if (typeof value === "object") {
      const record = value as { value?: unknown; queryChunks?: unknown }
      if (Array.isArray(record.value)) walk(record.value)
      if (Array.isArray(record.queryChunks)) walk(record.queryChunks)
    }
  }
  walk(node)
  return out.join(" ")
}

describe("clinicOwnsClientsOwnLineHidden", () => {
  it("filters owns_clients own-line service_records out of clinic lists", () => {
    const fragment = sqlText(clinicOwnsClientsOwnLineHidden())
    expect(fragment).toContain("owns_clients")
    expect(fragment).toContain("not exists")
    expect(fragment).toContain("own_sr.line_id")
  })

  it("is always applied in recallListFilterWhere", () => {
    const where = recallListFilterWhere({}, { role: "secretary", lineId: null })
    expect(where).toBeDefined()
    expect(sqlText(where)).toContain("owns_clients")
  })
})
