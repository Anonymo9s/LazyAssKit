import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const patientsRoot = join(process.cwd(), "src/app/(app)/patients")

describe("patient birth date UI wiring", () => {
  it("create form sends optional Jalali birthDate via toIsoDateOnly", () => {
    const src = readFileSync(join(patientsRoot, "page.tsx"), "utf8")
    expect(src).toContain('import { JalaliDatePicker } from "@/components/jalali-date-picker"')
    expect(src).toContain("toIsoDateOnly")
    expect(src).toContain('id="p-birth"')
    expect(src).toContain("تاریخ تولد")
    expect(src).toContain("birthDate: toIsoDateOnly(birthDate)")
    expect(src).toContain("setBirthDate(null)")
  })

  it("profile header shows Jalali birth day beside age", () => {
    const src = readFileSync(join(patientsRoot, "[id]/page.tsx"), "utf8")
    expect(src).toContain("formatJalaliDay")
    expect(src).toContain("formatJalaliDay(birthDay)")
    expect(src).toContain("birthJalali")
    expect(src).toContain("ساله")
    // edit picker still date-only local (no UTC midnight)
    expect(src).toContain("birthDate: birthDate ? toIsoDateOnly(birthDate) : null")
    expect(src).toContain('id="pe-birth"')
  })
})
