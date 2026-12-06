import { describe, expect, it } from "vitest"
import {
  buildCustomSchema,
  mergeCustomValues,
  validateCustomValues,
  type CustomFieldDef,
} from "./custom-fields"

const def = (
  o: Pick<CustomFieldDef, "key" | "label" | "fieldType"> & Partial<CustomFieldDef>,
): CustomFieldDef => ({
  id: o.key,
  tenantId: "t",
  entity: "patient",
  options: null,
  required: false,
  active: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...o,
})

describe("buildCustomSchema", () => {
  it("enforces required fields", () => {
    const defs = [def({ key: "allergy", label: "حساسیت", fieldType: "text", required: true })]
    const r = validateCustomValues(defs, {})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.allergy).toBe("حساسیت الزامی است")

    expect(validateCustomValues(defs, { allergy: "" }).ok).toBe(false)
    expect(validateCustomValues(defs, { allergy: "پنی‌سیلین" }).ok).toBe(true)
  })

  it("allows optional fields to be absent", () => {
    const defs = [def({ key: "note", label: "یادداشت", fieldType: "text" })]
    expect(validateCustomValues(defs, {})).toEqual({ ok: true, data: {} })
  })

  it("ignores inactive defs", () => {
    const defs = [
      def({ key: "old", label: "قدیمی", fieldType: "text", required: true, active: false }),
    ]
    expect(validateCustomValues(defs, {}).ok).toBe(true)
  })

  it("rejects select values outside options", () => {
    const defs = [
      def({ key: "skin", label: "نوع پوست", fieldType: "select", options: ["چرب", "خشک"] }),
    ]
    expect(validateCustomValues(defs, { skin: "خشک" }).ok).toBe(true)
    const bad = validateCustomValues(defs, { skin: "مختلط" })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.errors.skin).toContain("نوع پوست")
  })

  it("validates multiselect arrays", () => {
    const defs = [
      def({
        key: "areas",
        label: "نواحی",
        fieldType: "multiselect",
        options: ["صورت", "دست"],
        required: true,
      }),
    ]
    expect(validateCustomValues(defs, { areas: ["صورت", "دست"] }).ok).toBe(true)
    expect(validateCustomValues(defs, { areas: [] }).ok).toBe(false)
    expect(validateCustomValues(defs, { areas: ["پا"] }).ok).toBe(false)
    expect(validateCustomValues(defs, { areas: "صورت" }).ok).toBe(false)
  })

  it("accepts only real numbers — no coercion from string/null", () => {
    const defs = [def({ key: "age", label: "سن", fieldType: "number", required: true })]
    expect(validateCustomValues(defs, { age: 42 })).toEqual({ ok: true, data: { age: 42 } })
    // مقدارها از JSON می‌آیند؛ coerce قبلاً null و "" را هم صفر می‌کرد
    expect(validateCustomValues(defs, { age: "42" }).ok).toBe(false)
    expect(validateCustomValues(defs, { age: null }).ok).toBe(false)
    expect(validateCustomValues(defs, { age: true }).ok).toBe(false)
  })

  it("validates date as day-only YYYY-MM-DD", () => {
    const defs = [def({ key: "since", label: "از تاریخ", fieldType: "date", required: true })]
    expect(validateCustomValues(defs, { since: "2026-08-08" }).ok).toBe(true)
    // لحظه کامل UTC دیگر پذیرفته نیست — باعث جابه‌جایی یک‌روزه timezone می‌شد
    expect(validateCustomValues(defs, { since: "2026-08-08T12:00:00.000Z" }).ok).toBe(false)
    const bad = validateCustomValues(defs, { since: "1405/05/17" })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.errors.since).toBe("قالب از تاریخ معتبر نیست")
  })

  it("fails loudly when a select def has no options", () => {
    const defs = [def({ key: "skin", label: "نوع پوست", fieldType: "select", options: [] })]
    expect(validateCustomValues(defs, { skin: "چرب" }).ok).toBe(false)
  })

  it("validates booleans", () => {
    const defs = [def({ key: "smoker", label: "سیگاری", fieldType: "boolean", required: true })]
    expect(validateCustomValues(defs, { smoker: false })).toEqual({
      ok: true,
      data: { smoker: false },
    })
    expect(validateCustomValues(defs, { smoker: "yes" }).ok).toBe(false)
  })

  it("strips unknown keys so stale jsonb never breaks validation", () => {
    const defs = [def({ key: "note", label: "یادداشت", fieldType: "text" })]
    const r = buildCustomSchema(defs).safeParse({ note: "ok", removedField: "خیلی قدیمی" })
    expect(r.success).toBe(true)
    expect(r.data).toEqual({ note: "ok" })
  })

  it("mergeCustomValues preserves keys of deactivated fields", () => {
    const defs = [
      def({ key: "note", label: "یادداشت", fieldType: "text" }),
      def({ key: "old", label: "قدیمی", fieldType: "text", active: false }),
    ]
    const r = mergeCustomValues({ old: "حفظ شود", note: "قبلی" }, defs, { note: "جدید" })
    expect(r).toEqual({ ok: true, data: { old: "حفظ شود", note: "جدید" } })
  })
})
