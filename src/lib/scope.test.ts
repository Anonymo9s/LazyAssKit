import { PgDialect } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"
import { patients } from "@/db/schema"
import { canAssignRecallTo, canReadOwner, canWriteLine, canWriteOwner, lineScope, ownerScope } from "./scope"
import type { SessionPayload } from "./session"

const LINE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const LINE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

const session = (role: SessionPayload["role"], lineId: string | null = null) => ({ role, lineId })

const dialect = new PgDialect()
const render = (session: { role: SessionPayload["role"]; lineId: string | null }) => {
  const scope = lineScope(session, patients.originLineId)
  expect(scope).toBeDefined()
  return dialect.sqlToQuery(scope!)
}

describe("lineScope", () => {
  it("does not filter for roles that see the whole clinic", () => {
    for (const role of ["management", "secretary", "sales"] as const) {
      expect(lineScope(session(role, LINE_A), patients.originLineId)).toBeUndefined()
    }
  })

  it("filters to the own line for the line role", () => {
    const query = render(session("line", LINE_A))
    expect(query.sql).toContain("origin_line_id")
    expect(query.params).toEqual([LINE_A])
  })

  it("shows nothing to a line user without a line — not everything", () => {
    // برگرداندن undefined در این حالت یعنی «همه چیز»، که نشت داده است
    expect(render(session("line", null)).sql).toBe("false")
  })
})

describe("ownerScope", () => {
  const renderOwner = (s: { role: SessionPayload["role"]; lineId: string | null }) => {
    const scope = ownerScope(s, patients.originLineId)
    expect(scope).toBeDefined()
    return dialect.sqlToQuery(scope!)
  }

  it("does not open the shared pool for the line role", () => {
    const query = renderOwner(session("line", LINE_A))
    expect(query.sql).not.toContain("is null")
    expect(query.params).toEqual([LINE_A])
  })

  it("stays open for roles that see the whole clinic", () => {
    for (const role of ["management", "secretary", "sales"] as const) {
      expect(ownerScope(session(role, LINE_A), patients.originLineId)).toBeUndefined()
    }
  })

  it("still shows nothing to a line user without a line", () => {
    expect(renderOwner(session("line", null)).sql).toBe("false")
  })
})

describe("canWriteLine", () => {
  it("lets full-access roles write into any line", () => {
    expect(canWriteLine(session("management"), LINE_B)).toBe(true)
    expect(canWriteLine(session("secretary"), LINE_B)).toBe(true)
  })

  it("limits the line role to its own line", () => {
    expect(canWriteLine(session("line", LINE_A), LINE_A)).toBe(true)
    expect(canWriteLine(session("line", LINE_A), LINE_B)).toBe(false)
    expect(canWriteLine(session("line", null), LINE_A)).toBe(false)
  })
})

describe("canReadOwner", () => {
  it("closes the shared pool and other lines for a line user", () => {
    expect(canReadOwner(session("line", LINE_A), null)).toBe(false)
    expect(canReadOwner(session("line", LINE_A), LINE_B)).toBe(false)
    expect(canReadOwner(session("line", LINE_A), LINE_A)).toBe(true)
    expect(canReadOwner(session("line", null), null)).toBe(false)
    expect(canReadOwner(session("sales"), null)).toBe(true)
    expect(canReadOwner(session("unknown" as "line"), null)).toBe(false)
  })
})

describe("canWriteOwner", () => {
  it("keeps the shared pool closed for line on write as well as read", () => {
    expect(canWriteOwner(session("management"), null)).toBe(true)
    expect(canWriteOwner(session("line", LINE_A), null)).toBe(false)
    expect(canWriteOwner(session("line", LINE_A), LINE_A)).toBe(true)
    expect(canWriteOwner(session("line", LINE_A), LINE_B)).toBe(false)
    expect(canWriteOwner(session("unknown" as "line"), LINE_A)).toBe(false)
  })
})

describe("canAssignRecallTo", () => {
  const target = (
    id: string,
    role: SessionPayload["role"],
    lineId: string | null,
    active = true,
  ) => ({ id, role, lineId, active })

  it("کاربر line را فقط به خودش و پروندهٔ همان لاین محدود می‌کند", () => {
    const actor = { uid: "user-a", role: "line" as const, lineId: LINE_A }
    expect(canAssignRecallTo(actor, LINE_A, target("user-a", "line", LINE_A))).toBe(true)
    expect(canAssignRecallTo(actor, LINE_A, target("user-b", "line", LINE_A))).toBe(false)
    expect(canAssignRecallTo(actor, null, target("user-a", "line", LINE_A))).toBe(false)
  })

  it("نقش سراسری را از سپردن پرونده به line نامرتبط یا کاربر غیرفعال بازمی‌دارد", () => {
    const actor = { uid: "manager", role: "management" as const, lineId: null }
    expect(canAssignRecallTo(actor, LINE_A, target("user-a", "line", LINE_A))).toBe(true)
    expect(canAssignRecallTo(actor, LINE_A, target("user-b", "line", LINE_B))).toBe(false)
    expect(canAssignRecallTo(actor, LINE_A, target("secretary", "secretary", null))).toBe(true)
    expect(canAssignRecallTo(actor, LINE_A, target("inactive", "sales", null, false))).toBe(false)
  })
})
