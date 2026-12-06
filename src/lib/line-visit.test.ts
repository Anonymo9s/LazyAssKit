import { describe, expect, it } from "vitest"
import {
  amountForOwnLineClientAppointment,
  isOwnLineVisit,
  LINE_VISIT_SERVICE_NAME,
  OWN_LINE_CLIENT_LABEL,
  OWN_LINE_CLIENT_OWNERSHIP_ERROR,
  ownLineClientOwnershipAllowed,
} from "./line-visit"

describe("isOwnLineVisit", () => {
  it("requires matching non-null line ids", () => {
    expect(isOwnLineVisit("a", "a")).toBe(true)
    expect(isOwnLineVisit("a", "b")).toBe(false)
    expect(isOwnLineVisit(null, "a")).toBe(false)
    expect(isOwnLineVisit("a", null)).toBe(false)
    expect(isOwnLineVisit(null, null)).toBe(false)
  })
})

describe("line-visit labels", () => {
  it("keeps the historical zero-rial workaround name and the new booking label", () => {
    expect(LINE_VISIT_SERVICE_NAME).toBe("ویزیت مراجع لاین (بدون هزینه)")
    expect(OWN_LINE_CLIENT_LABEL).toBe("مراجع خود لاین")
  })
})

describe("amountForOwnLineClientAppointment", () => {
  it("zeros any client/catalog amount on own-line appointments (T-19)", () => {
    expect(amountForOwnLineClientAppointment(true, 2_500_000)).toBe(0)
    expect(amountForOwnLineClientAppointment(true, 0)).toBe(0)
    expect(amountForOwnLineClientAppointment(false, 2_500_000)).toBe(2_500_000)
  })
})

describe("ownLineClientOwnershipAllowed (owner)", () => {
  it("allows the flag only when file owner line matches provider line", () => {
    expect(ownLineClientOwnershipAllowed(false, "a", "b")).toBe(true)
    expect(ownLineClientOwnershipAllowed(true, "a", "a")).toBe(true)
    expect(ownLineClientOwnershipAllowed(true, "a", "b")).toBe(false)
    expect(ownLineClientOwnershipAllowed(true, null, "a")).toBe(false)
    expect(ownLineClientOwnershipAllowed(true, "a", null)).toBe(false)
  })

  it("keeps a single Persian ownership error for UI and API", () => {
    expect(OWN_LINE_CLIENT_OWNERSHIP_ERROR).toContain("مالکیت پرونده")
  })
})
