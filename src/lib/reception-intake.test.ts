import { describe, expect, it } from "vitest"
import { patientCreateSchema } from "@/lib/schemas"
import { buildReceptionPatientCreateBody } from "./reception-intake"

describe("buildReceptionPatientCreateBody", () => {
  it("partial path only sends name+phone+fileStatus (LAZ-36)", () => {
    const body = buildReceptionPatientCreateBody({
      partial: true,
      name: "سارا احمدی",
      phone: "09121112233",
      originLineId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      source: "walk_in",
      custom: { file_no: "1" },
    })
    expect(body).toEqual({
      name: "سارا احمدی",
      phone: "09121112233",
      fileStatus: "partial",
    })
    expect(patientCreateSchema.safeParse(body).success).toBe(true)
  })

  it("complete path keeps ownership/source/custom and omits fileStatus", () => {
    const body = buildReceptionPatientCreateBody({
      partial: false,
      name: "سارا احمدی",
      phone: "09121112233",
      originLineId: null,
      originProviderId: null,
      source: "walk_in",
      custom: { file_no: "۱۲" },
    })
    expect(body.fileStatus).toBeUndefined()
    expect(body.source).toBe("walk_in")
    expect(body.custom).toEqual({ file_no: "۱۲" })
    expect(patientCreateSchema.safeParse(body).success).toBe(true)
  })

  it("partial without phone fails schema (reception must collect mobile)", () => {
    const body = buildReceptionPatientCreateBody({
      partial: true,
      name: "سارا",
      phone: "",
    })
    expect(patientCreateSchema.safeParse(body).success).toBe(false)
  })
})
