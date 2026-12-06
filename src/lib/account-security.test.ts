import { describe, expect, it } from "vitest"
import { refreshSessionAccess, type SessionPayload, type LiveUserAccess } from "./session"
import { checkDeactivation } from "./user-db"

const session: SessionPayload = { uid: "user-a", tid: "tenant-a", role: "management", lineId: "old-line", owner: true, exp: 9999999999 }
const user: LiveUserAccess = { id: "user-a", tenantId: "tenant-a", active: true, role: "line", lineId: "new-line", isOwner: false }
describe("live account access", () => {
  it("replaces stale role, ownership and line without extending the session", () => {
    expect(refreshSessionAccess(session, user)).toEqual({ ...session, role: "line", lineId: "new-line", owner: false })
  })
  it.each([null, undefined, { ...user, active: false }, { ...user, tenantId: "other" }, { ...user, id: "other" }])("fails closed for missing/inactive/mismatched identity", (row) => {
    expect(() => refreshSessionAccess(session, row)).toThrow()
  })
  it("rejects a null human id", () => expect(() => refreshSessionAccess({ ...session, uid: null }, user)).toThrow())
})
describe("shared account deactivation policy", () => {
  const target = { id: "target", role: "management", active: true, isOwner: false }
  it("denies self, owner and the last active manager", () => {
    expect(() => checkDeactivation(target, "target", true)).toThrow()
    expect(() => checkDeactivation({ ...target, isOwner: true }, "actor", true)).toThrow()
    expect(() => checkDeactivation(target, "actor", false)).toThrow()
  })
  it("allows other accounts and idempotent deactivation", () => {
    expect(() => checkDeactivation(target, "actor", true)).not.toThrow()
    expect(() => checkDeactivation({ ...target, active: false }, "actor", false)).not.toThrow()
    expect(() => checkDeactivation({ ...target, role: "line" }, "actor", false)).not.toThrow()
  })
})
