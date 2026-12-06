import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const root = join(process.cwd(), "src/app/api/v1")

/** هر مسیر قفل‌شده باید در فایل route خودش assert را صدا بزند */
const GATED: { label: string; file: string; needle: string }[] = [
  {
    label: "POST /service-records",
    file: "service-records/route.ts",
    needle: "assertPatientFileAllowsClinical",
  },
  {
    label: "PATCH /appointments/:id (check-in / prepaid / auto visit)",
    file: "appointments/[id]/route.ts",
    needle: "assertPatientFileAllowsClinical",
  },
  {
    label: "POST /patient-packages",
    file: "patient-packages/route.ts",
    needle: "assertPatientFileAllowsClinical",
  },
  {
    label: "POST /patient-packages/:id/payments",
    file: "patient-packages/[id]/payments/route.ts",
    needle: "assertPatientFileAllowsClinical",
  },
  {
    label: "POST /payments",
    file: "payments/route.ts",
    needle: "assertPatientFileAllowsClinical",
  },
  {
    label: "POST /patients/:id/photos",
    file: "patients/[id]/photos/route.ts",
    needle: "assertPatientIdAllowsClinical",
  },
]

describe("partial patient hard locks wired in routes", () => {
  for (const gate of GATED) {
    it(`gates ${gate.label}`, () => {
      const src = readFileSync(join(root, gate.file), "utf8")
      expect(src).toContain(gate.needle)
    })
  }

  it("appointment route locks arrived/in_visit and prepaid", () => {
    const src = readFileSync(join(root, "appointments/[id]/route.ts"), "utf8")
    expect(src).toContain('next.status === "arrived"')
    expect(src).toContain('next.status === "in_visit"')
    expect(src).toContain("prepaidChanged")
  })
})
