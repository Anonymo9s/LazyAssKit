import { describe, expect, it } from "vitest"
import { appointmentCreateSchema, serviceRecordCreateSchema } from "@/lib/schemas"

const baseService = {
  patientId: "11111111-1111-4111-8111-111111111111",
  serviceId: "22222222-2222-4222-8222-222222222222",
  providerId: "33333333-3333-4333-8333-333333333333",
  lineId: "44444444-4444-4444-8444-444444444444",
  performedAt: "2026-11-26T12:00:00.000Z",
  amount: 1_000_000,
}

describe("ص4 require method on new paidAmount", () => {
  it("rejects paidAmount > 0 without paymentMethod", () => {
    const r = serviceRecordCreateSchema.safeParse({ ...baseService, paidAmount: 500_000 })
    expect(r.success).toBe(false)
  })

  it("accepts paidAmount > 0 with till method", () => {
    const r = serviceRecordCreateSchema.safeParse({
      ...baseService,
      paidAmount: 500_000,
      paymentMethod: "pos",
    })
    expect(r.success).toBe(true)
  })

  it("allows paidAmount 0 without method", () => {
    const r = serviceRecordCreateSchema.safeParse({ ...baseService, paidAmount: 0 })
    expect(r.success).toBe(true)
  })
})

describe("ص4 require depositMethod on new prepaid", () => {
  const baseAppt = {
    patientId: "11111111-1111-4111-8111-111111111111",
    providerId: "33333333-3333-4333-8333-333333333333",
    startsAt: "2026-11-26T09:00:00.000+03:30",
    endsAt: "2026-11-26T10:00:00.000+03:30",
    note: "تست",
  }

  it("rejects prepaid without depositMethod", () => {
    const r = appointmentCreateSchema.safeParse({ ...baseAppt, prepaidAmount: 200_000 })
    expect(r.success).toBe(false)
  })

  it("accepts prepaid with depositMethod", () => {
    const r = appointmentCreateSchema.safeParse({
      ...baseAppt,
      prepaidAmount: 200_000,
      depositMethod: "transfer",
    })
    expect(r.success).toBe(true)
  })
})
