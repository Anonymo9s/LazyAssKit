import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  PAYMENT_ENTRY_METHODS,
  PAYMENT_METHOD_LABEL,
  TILL_ENTRY_METHODS,
} from "./visit-types"

describe("payment entry UI (no cash / payment-date label)", () => {
  it("excludes cash from new entry methods but keeps label for history", () => {
    expect(PAYMENT_ENTRY_METHODS).not.toContain("cash")
    expect(PAYMENT_ENTRY_METHODS).toEqual(["pos", "transfer", "credit", "cheque"])
    expect(TILL_ENTRY_METHODS).toEqual(["pos", "transfer"])
    expect(PAYMENT_METHOD_LABEL.cash).toBe("نقدی")
    expect(PAYMENT_METHOD_LABEL.pos).toBe("کارت‌خوان")
    expect(PAYMENT_METHOD_LABEL.transfer).toBe("کارت‌به‌کارت")
  })

  it("payment dialogs use تاریخ واقعی پرداخت, not روز صندوق as the field label", () => {
    const files = [
      "src/app/(app)/cash/custom-payment-dialog.tsx",
      "src/app/(app)/cash/payment-edit-dialog.tsx",
      "src/app/(app)/patients/[id]/packages-section.tsx",
    ]
    for (const rel of files) {
      const src = readFileSync(join(process.cwd(), rel), "utf8")
      expect(src).toContain("تاریخ واقعی پرداخت")
      // Field <Label> must not still say روز صندوق
      expect(src).not.toMatch(/<Label[^>]*>روز صندوق<\/Label>/)
    }
  })

  it("cash-rail / custom-payment / deposit toggles do not offer نقدی for new entry", () => {
    const rail = readFileSync(join(process.cwd(), "src/app/(app)/cash/cash-rail.tsx"), "utf8")
    expect(rail).toContain("PAYMENT_ENTRY_METHODS")
    expect(rail).not.toMatch(/METHODS = Object\.keys\(PAYMENT_METHOD_LABEL\)/)

    const custom = readFileSync(
      join(process.cwd(), "src/app/(app)/cash/custom-payment-dialog.tsx"),
      "utf8",
    )
    expect(custom).toContain("TILL_ENTRY_METHODS")
    expect(custom).not.toMatch(/\["pos", "cash", "transfer"\]/)

    const appt = readFileSync(
      join(process.cwd(), "src/app/(app)/appointments/appointment-panel.tsx"),
      "utf8",
    )
    expect(appt).toContain('(["pos", "transfer"] as const)')
    expect(appt).not.toMatch(/\(\["pos", "cash", "transfer"\] as const\)/)
  })

  it("day-close export header still says روز صندوق (cash day, not payment date)", () => {
    const exportData = readFileSync(join(process.cwd(), "src/lib/export-data.ts"), "utf8")
    expect(exportData).toContain('c("روز صندوق", s.cashDayCloses.day')
  })
})
