import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionPayload, UserRole } from "./session"
import {
  DRILLDOWN_METRICS,
  MANAGER_DASHBOARD_ROLES,
  parseDrilldownMetric,
} from "./manager-dashboard-drilldown"
import { parseManagerDashboardWindow } from "./manager-dashboard-window"

const TID = "11111111-1111-4111-8111-111111111111"
const UID = "22222222-2222-4222-8222-222222222222"

const state = vi.hoisted(() => ({
  session: null as SessionPayload | null,
  capturedRoles: null as UserRole[] | undefined | null,
  tenantCalls: 0,
}))

vi.mock("@/lib/api-utils", async (original) => {
  const actual = await original<typeof import("@/lib/api-utils")>()
  return {
    ...actual,
    withAuth:
      (
        handler: (req: Request, ctx: { session: SessionPayload }) => Promise<Response>,
        roles?: UserRole[],
      ) =>
      async (req: Request) => {
        state.capturedRoles = roles
        if (!state.session) return actual.jsonError(401, "وارد نشده‌اید")
        if (roles?.length && !roles.includes(state.session.role)) {
          return actual.jsonError(403, "دسترسی لازم را ندارید")
        }
        return handler(req, { session: state.session })
      },
  }
})

vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  withTenant: async () => {
    state.tenantCalls += 1
    throw new Error("tenant should not run for authz-denied roles")
  },
}))

import { GET as drilldown } from "@/app/api/v1/manager-dashboard/drilldown/route"

function session(role: UserRole): SessionPayload {
  return {
    uid: UID,
    tid: TID,
    role,
    lineId: role === "line" ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" : null,
    owner: role === "management",
    exp: 9_999_999_999,
  }
}

beforeEach(() => {
  state.session = session("management")
  state.capturedRoles = null
  state.tenantCalls = 0
})

describe("manager dashboard drill-down authz", () => {
  it("registers management as the only allowed role", () => {
    expect([...MANAGER_DASHBOARD_ROLES]).toEqual(["management"])
  })

  it.each(["sales", "secretary", "line"] as const)("refuses %s before tenant work", async (role) => {
    state.session = session(role)
    const res = await drilldown(
      new Request("http://localhost/api/v1/manager-dashboard/drilldown?metric=revenue&days=7"),
      {},
    )
    expect(res.status).toBe(403)
    expect(state.capturedRoles).toEqual(["management"])
    expect(state.tenantCalls).toBe(0)
  })

  it("rejects an unknown metric with 400 without tenant work", async () => {
    const res = await drilldown(
      new Request("http://localhost/api/v1/manager-dashboard/drilldown?metric=not-a-metric&days=7"),
      {},
    )
    expect(res.status).toBe(400)
    expect(state.capturedRoles).toEqual(["management"])
    expect(state.tenantCalls).toBe(0)
  })
})

describe("drill-down metric parser", () => {
  it("accepts every known metric and rejects others", () => {
    for (const m of DRILLDOWN_METRICS) expect(parseDrilldownMetric(m)).toBe(m)
    expect(parseDrilldownMetric("nope")).toBeNull()
    expect(parseDrilldownMetric(null)).toBeNull()
  })
})

describe("manager dashboard window", () => {
  it("accepts preset days and rejects other day counts", () => {
    expect(parseManagerDashboardWindow(new URLSearchParams("days=7")).ok).toBe(true)
    expect(parseManagerDashboardWindow(new URLSearchParams("days=14")).ok).toBe(false)
  })

  it("parses inclusive from/to into a half-open window", () => {
    const w = parseManagerDashboardWindow(new URLSearchParams("from=2026-01-01&to=2026-01-07"))
    expect(w.ok).toBe(true)
    if (!w.ok) return
    expect(w.days).toBe(7)
  })
})
