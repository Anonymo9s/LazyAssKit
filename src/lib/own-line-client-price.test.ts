import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { amountForOwnLineClientAppointment, OWN_LINE_CLIENT_OWNERSHIP_ERROR } from "./line-visit"

const apiRoot = join(process.cwd(), "src/app/api/v1")
const visitView = join(process.cwd(), "src/app/(app)/visit/visit-view.tsx")
const appointmentPanel = join(process.cwd(), "src/app/(app)/appointments/appointment-panel.tsx")

describe("T-19 own-line client price zeroing", () => {
  it("helper zeros catalog prices only when the appointment flag is set", () => {
    expect(amountForOwnLineClientAppointment(true, 1_800_000)).toBe(0)
    expect(amountForOwnLineClientAppointment(false, 1_800_000)).toBe(1_800_000)
  })

  it("POST /service-records forces amount through the own-line helper", () => {
    const src = readFileSync(join(apiRoot, "service-records/route.ts"), "utf8")
    expect(src).toContain("amountForOwnLineClientAppointment")
    expect(src).toContain("ownLineClient: schema.appointments.ownLineClient")
    expect(src).toContain("const paidAmount = ownLineClient ? 0 : body.paidAmount")
  })

  it("PATCH /service-records/:id cannot raise price on own-line appointments", () => {
    const src = readFileSync(join(apiRoot, "service-records/[id]/route.ts"), "utf8")
    expect(src).toContain("amountForOwnLineClientAppointment")
    expect(src).toContain("ownLineClient: schema.appointments.ownLineClient")
    expect(src).toContain("const nextAmount = amountForOwnLineClientAppointment(ownLineClient, money.amount)")
  })

  it("GET /visits exposes ownLineClient so the visit panel can end without a paid service", () => {
    const src = readFileSync(join(apiRoot, "visits/route.ts"), "utf8")
    expect(src).toContain("ownLineClient: appts.ownLineClient")
    expect(src).toContain("ownLineClient: mine ? r.ownLineClient : false")
  })

  it("visit panel allows ending own-line visits with no records and posts amount 0", () => {
    const src = readFileSync(visitView, "utf8")
    expect(src).toContain("needsServiceToEnd")
    expect(src).toContain("current.ownLineClient ? 0 : service.defaultPrice")
    expect(src).toContain("مراجع خود لاین — بدون هزینه")
    expect(src).toContain("ownLineClient={ownLineClient}")
  })

  it("visit service picker zeros displayed catalog prices for own-line", () => {
    const src = readFileSync(join(process.cwd(), "src/app/(app)/visit/service-picker.tsx"), "utf8")
    expect(src).toContain("ownLineClient?: boolean")
    expect(src).toContain("ownLineClient ? { ...s, defaultPrice: 0 } : s")
    expect(src).toContain("بدون هزینه ثبت شود")
  })
})

describe("T-19 / owner ownership gate", () => {
  it("POST and PATCH appointments reject mismatched ownership with the shared Persian message", () => {
    const post = readFileSync(join(apiRoot, "appointments/route.ts"), "utf8")
    const patch = readFileSync(join(apiRoot, "appointments/[id]/route.ts"), "utf8")
    expect(post).toContain("ownLineClientOwnershipAllowed")
    expect(post).toContain("OWN_LINE_CLIENT_OWNERSHIP_ERROR")
    expect(patch).toContain("ownLineClientOwnershipAllowed")
    expect(patch).toContain("OWN_LINE_CLIENT_OWNERSHIP_ERROR")
    expect(patch).toContain("body.ownLineClient !== undefined ? body.ownLineClient : current.ownLineClient")
  })

  it("appointment panel disables the option with the ownership hint when not owned", () => {
    const src = readFileSync(appointmentPanel, "utf8")
    expect(src).toContain("OWN_LINE_CLIENT_OWNERSHIP_ERROR")
    expect(src).toContain("disabled={!canOwnLineClient}")
    expect(src).toContain("patientId && pickedProvider")
    expect(src).toContain('"بدون خدمت، بدون چک‌این و چک‌اوت')
    expect(OWN_LINE_CLIENT_OWNERSHIP_ERROR).toContain("مالکیت پرونده")
  })
})
