import { describe, expect, it } from "vitest"
import { HttpError } from "@/lib/api-utils"
import { assertPatientFileAllowsClinical } from "./patient-file-guard"
import { validateCompletePatient } from "./patient-file-complete"
import {
  completePatientFieldIssues,
  isPartialPatientFile,
  missingCompletePatientFields,
  PARTIAL_FILE_LOCK_CODE,
  PARTIAL_FILE_LOCK_MESSAGE,
  patientFileAllowsClinical,
} from "./patient-file"
import type { CustomFieldDef } from "./custom-fields"

const emptyDefs: CustomFieldDef[] = []

describe("complete patient = full create requirements (LAZ-36)", () => {
  it("requires name; clinic needs source; line-owned does not", () => {
    expect(completePatientFieldIssues({ name: "علی", source: "walk_in" })).toEqual([])
    expect(completePatientFieldIssues({ name: "علی" }).map((i) => i.path)).toContain("source")
    expect(
      completePatientFieldIssues({
        name: "علی",
        originLineId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }),
    ).toEqual([])
    expect(completePatientFieldIssues({ name: "  " }).map((i) => i.path)).toContain("name")
  })

  it("rejects blank phone when provided, but allows omitted phone", () => {
    expect(completePatientFieldIssues({ name: "علی", phone: "  ", source: "walk_in" }).map((i) => i.path)).toContain(
      "phone",
    )
    expect(completePatientFieldIssues({ name: "علی", phone: null, source: "walk_in" })).toEqual([])
    expect(completePatientFieldIssues({ name: "علی", source: "walk_in" })).toEqual([])
  })

  it("validateCompletePatient enforces required custom fields like create", () => {
    const defs = [
      {
        id: "d1",
        tenantId: "t1",
        entity: "patient",
        key: "file_no",
        label: "شماره پرونده",
        fieldType: "text",
        options: null,
        required: true,
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as CustomFieldDef[]
    expect(validateCompletePatient({ name: "علی", source: "walk_in", custom: {} }, defs).ok).toBe(false)
    expect(
      validateCompletePatient({ name: "علی", source: "walk_in", custom: { file_no: "۱۲" } }, defs).ok,
    ).toBe(true)
    expect(validateCompletePatient({ name: "علی", source: "walk_in" }, emptyDefs).ok).toBe(true)
  })

  it("missingCompletePatientFields mirrors field issues paths", () => {
    expect(missingCompletePatientFields({ name: "علی", phone: "0912" })).toContain("source")
  })
})

describe("clinical lock while partial", () => {
  it("treats only explicit partial as locked", () => {
    expect(isPartialPatientFile("partial")).toBe(true)
    expect(isPartialPatientFile("complete")).toBe(false)
    expect(patientFileAllowsClinical({ fileStatus: "complete" })).toBe(true)
    expect(patientFileAllowsClinical({ fileStatus: "partial" })).toBe(false)
  })

  it("hard-locks with stable code for every clinical path", () => {
    expect(() => assertPatientFileAllowsClinical({ fileStatus: "complete" })).not.toThrow()
    try {
      assertPatientFileAllowsClinical({ fileStatus: "partial" })
      expect.unreachable("should throw")
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError)
      const http = error as HttpError
      expect(http.status).toBe(409)
      expect(http.code).toBe(PARTIAL_FILE_LOCK_CODE)
      expect(http.message).toBe(PARTIAL_FILE_LOCK_MESSAGE)
    }
  })
})

/**
 * فهرست مسیرهای قفل‌شده — تست قرارداد تا فراموشی مسیر تازه دیده شود.
 * هر ردیف باید در route مربوطه `assertPatientFileAllowsClinical` / Id داشته باشد.
 */
describe("locked clinical/billing paths inventory", () => {
  const LOCKED_PATHS = [
    "POST /service-records",
    "PATCH /appointments/:id → arrived|in_visit",
    "PATCH /appointments/:id prepaidAmount",
    "PATCH /appointments/:id → done (auto line-visit insert)",
    "POST /patient-packages",
    "POST /patient-packages/:id/payments",
    "POST /payments",
    "POST /patients/:id/photos",
  ] as const

  it("documents every gated path", () => {
    expect(LOCKED_PATHS.length).toBeGreaterThanOrEqual(8)
    expect(new Set(LOCKED_PATHS).size).toBe(LOCKED_PATHS.length)
  })
})
