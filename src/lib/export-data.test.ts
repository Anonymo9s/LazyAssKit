import { PgDialect } from "drizzle-orm/pg-core"
import { describe, expect, it, vi } from "vitest"
import type { Tx } from "@/db"
import { EXPORT_DATA, exportCell, exportQuery, readExport } from "./export-data"
import { defaultExportKey, EXPORT_OPTIONS, exportKey, exportOptionsByGroup } from "./export-options"
import { parseExportParams } from "./export-request"

describe("export projections and limits", () => {
  it("validates chunk cursors and supported line filters", () => {
    const id = "00000000-0000-4000-8000-000000000001"
    expect(parseExportParams(new URLSearchParams(`section=patients&chunk=1&after=${id}&line=${id}`))).toMatchObject({ chunk: true, after: id, line: id })
    for (const query of ["section=patients&chunk=2", "section=patients&chunk=1&after=bad", `section=patients&after=${id}`, `section=payments&line=${id}`]) {
      expect(() => parseExportParams(new URLSearchParams(query))).toThrow()
    }
    const query = new PgDialect().sqlToQuery(exportQuery("patients", "tenant", undefined, undefined, { chunk: true, after: id, line: id }))
    expect(query.sql).toContain('"id" >')
    expect(query.sql).toContain('"origin_line_id" =')
    expect(query.params).toEqual(["tenant", id, id, 10001])
  })
  it("returns an explicit continuation without exceeding the file limit", async () => {
    const rows = Array.from({ length: 10001 }, (_, index) => ({ c0: String(index) }))
    const execute = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ rows })
    const result = await readExport({ execute } as unknown as Tx, "patients", "test", undefined, undefined, { chunk: true })
    expect(result.rows).toHaveLength(10000)
    expect(result.next).toBe("9999")
  })
  it("covers every UI option with static, tenant-scoped capped queries", () => {
    expect(Object.keys(EXPORT_DATA).sort()).toEqual(EXPORT_OPTIONS.map((option) => option.key).sort())
    for (const { key } of EXPORT_OPTIONS) {
      const mode = key === "cash-ledger" ? { excelLedger: true } : {}
      const query = new PgDialect().sqlToQuery(exportQuery(key, "synthetic-tenant", undefined, undefined, {}, mode))
      expect(query.sql).toContain('"tenant_id" = $1')
      expect(query.params[0]).toBe("synthetic-tenant")
      expect(query.params.at(-1)).toBe(10001)
      expect(query.sql).not.toMatch(/select\s+\*|password|api_tokens|sms_outbox|audit_logs/i)
      expect(query.sql).toContain("order by")
    }
    expect(exportKey("__proto__")).toBeNull()
    expect(exportKey("users")).toBeNull()
    expect(defaultExportKey("/consumables")).toBe("inventory")
  })
  it("hides cash-ledger from the default UI catalogue when excel ledger is off", () => {
    const off = exportOptionsByGroup().flatMap((group) => group.options)
    const on = exportOptionsByGroup({ excelLedger: true }).flatMap((group) => group.options)
    expect(off.map((entry) => entry.key)).not.toContain("cash-ledger")
    expect(on.map((entry) => entry.key)).toContain("cash-ledger")
    expect(off.map((entry) => entry.key)).toContain("cash-day-closes")
    expect(off.find((entry) => entry.key === "payments")?.date).toBe("تاریخ ثبت پرداخت")
    expect(on.find((entry) => entry.key === "payments")?.date).toBe("روز صندوق")
  })
  it("binds dates and tenant instead of interpolating untrusted input", () => {
    const from = new Date("2026-09-18T00:00:00+03:30")
    const to = new Date("2026-09-19T00:00:00+03:30")
    const query = new PgDialect().sqlToQuery(exportQuery("appointments", "' or true --", from, to))
    expect(query.sql).not.toContain("or true")
    expect(query.sql).toContain('"starts_at" >=')
    expect(query.sql).toContain('"starts_at" <')
    expect(query.params).toContain("' or true --")
  })
  it("keeps precision, phone zeroes, negative numeric amounts and Tehran dates", () => {
    expect(exportCell("09000000001", "text")).toBe("09000000001")
    expect(exportCell("9223372036854775807", "number")).toBe("9223372036854775807")
    expect(exportCell("-1250.25", "number")).toBe(-1250.25)
    expect(exportCell("2026-03-20T21:00:00Z", "date")).toContain("1405/01/01")
    expect(exportCell("2026-03-20T21:00:00Z", "date")).toContain("00:30")
    expect(exportCell("booked", "label")).toBe("نوبت ثبت‌شده")
    expect(exportCell("pos", "label")).toBe("کارت‌خوان")
    expect(exportCell("transfer", "label")).toBe("کارت‌به‌کارت")
    expect(exportCell("cash", "label")).toBe("نقدی")
    expect(exportCell(null, "date")).toBeNull()
  })
  it("filters settlements by Jalali period overlap and skips dates on snapshots", () => {
    const from = new Date("2026-10-22T20:30:00.000Z")
    const until = new Date("2026-11-21T20:30:00.000Z")
    const settle = new PgDialect().sqlToQuery(exportQuery("settlements", "tenant", from, until))
    expect(settle.sql).toContain('"period"')
    expect(settle.sql).not.toContain('"created_at" >=')
    expect(settle.params).toContain("1405-08")
    const stock = new PgDialect().sqlToQuery(exportQuery("inventory", "tenant", from, until))
    expect(stock.sql).not.toContain('"created_at" >=')
    expect(stock.params).toEqual(["tenant", 10001])
    const closes = new PgDialect().sqlToQuery(exportQuery("cash-day-closes", "tenant", from, until))
    expect(closes.sql).toContain('"day"')
    expect(closes.params).toContain("2026-10-23")
  })
  it("projects appointment payment ledger for service-records paid column", () => {
    const query = new PgDialect().sqlToQuery(exportQuery("service-records", "tenant"))
    expect(query.sql).toMatch(/payments/i)
    expect(query.sql).toMatch(/appointment_id/i)
    // Zero-amount siblings must share the ledger (count divisor), not each take 100%.
    expect(query.sql).toMatch(/count\(\*\)/i)
  })
  it("refuses overflow and accepts exactly the limit", async () => {
    const execute = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: Array.from({ length: 10001 }, () => ({})) })
    await expect(readExport({ execute } as unknown as Tx, "patients", "test")).rejects.toMatchObject({ status: 413 })
    execute.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: Array.from({ length: 10000 }, () => ({})) })
    expect((await readExport({ execute } as unknown as Tx, "patients", "test")).rows).toHaveLength(10000)
  })
  it("rejects cash-ledger when excelLedger is off", async () => {
    const execute = vi.fn()
    await expect(readExport({ execute } as unknown as Tx, "cash-ledger", "tenant")).rejects.toMatchObject({
      status: 400,
      message: "این گزارش هنوز فعال نشده؛ از مدیر سیستم بخواهید روشنش کند",
    })
    expect(execute).not.toHaveBeenCalled()
  })
  it("projects active cash-ledger by business_day when excelLedger is on", () => {
    const from = new Date("2026-10-22T20:30:00.000Z")
    const until = new Date("2026-11-21T20:30:00.000Z")
    const query = new PgDialect().sqlToQuery(exportQuery("cash-ledger", "tenant", from, until, {}, { excelLedger: true }))
    expect(query.sql).toMatch(/cash_ledger_entries/i)
    expect(query.sql).toMatch(/voided_at/i)
    expect(query.sql).toMatch(/business_day/i)
    expect(query.sql).toMatch(/late_entry/i)
    expect(query.params).toContain("tenant")
    expect(query.params).toContain("2026-10-23")
  })
  it("backs payments and package-payments with ledger source filters when on", () => {
    const pay = new PgDialect().sqlToQuery(exportQuery("payments", "tenant", undefined, undefined, {}, { excelLedger: true }))
    expect(pay.sql).toMatch(/cash_ledger_entries/i)
    expect(pay.sql).toMatch(/source/i)
    expect(pay.params).toContain("payments")
    const pkg = new PgDialect().sqlToQuery(exportQuery("package-payments", "tenant", undefined, undefined, {}, { excelLedger: true }))
    expect(pkg.sql).toMatch(/cash_ledger_entries/i)
    expect(pkg.params).toContain("package_payments")
  })
  it("enriches cash-day-closes with variance columns when excelLedger is on", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        rows: [{
          c0: "id-1", c1: "2026-11-01", c2: "مدیر", c3: "2026-11-01T20:00:00Z",
          c4: "100", c5: "90", c6: "-10", c7: "50", c8: "50", c9: "0", c10: "0", c11: "اختلاف آزمایشی",
        }],
      })
    const result = await readExport({ execute } as unknown as Tx, "cash-day-closes", "tenant", undefined, undefined, {}, { excelLedger: true })
    expect(result.headers).toEqual(expect.arrayContaining([
      "مورد انتظار کارت‌خوان+نقد (ریال)",
      "اختلاف کارت‌به‌کارت (ریال)",
      "بدون روش (ریال)",
      "دلیل اختلاف",
    ]))
    expect(result.rows[0]).toContain("اختلاف آزمایشی")
    const off = new PgDialect().sqlToQuery(exportQuery("cash-day-closes", "tenant"))
    expect(off.sql).not.toMatch(/pos_expected/i)
    const on = new PgDialect().sqlToQuery(exportQuery("cash-day-closes", "tenant", undefined, undefined, {}, { excelLedger: true }))
    expect(on.sql).toMatch(/pos_expected/i)
  })
  it("maps late and source labels for ledger cells", () => {
    expect(exportCell(true, "label")).toBe("بله")
    expect(exportCell(false, "label")).toBe("خیر")
    expect(exportCell("package_payments", "label")).toBe("قسط دوره")
    expect(exportCell("prepaid", "label")).toBe("پیش‌پرداخت")
    expect(exportCell("2026-11-01", "date")).toMatch(/1405/)
  })
})

describe("export date range", () => {
  it("includes both boundary days in Tehran", () => {
    const range = parseExportParams(new URLSearchParams("section=patients&from=2026-09-18&to=2026-09-18"))
    expect(range.start?.toISOString()).toBe("2026-09-17T20:30:00.000Z")
    expect(range.until?.toISOString()).toBe("2026-09-18T20:30:00.000Z")
    expect(parseExportParams(new URLSearchParams("section=patients")).start).toBeUndefined()
  })
  it.each(["section=patients&from=2026-02-30", "section=patients&to=", "section=patients&from=2026-09-19&to=2026-09-18", "section=users", "section=patients&tenant=other", "section=patients&section=services"]) ("rejects ambiguous/invalid input: %s", (query) => {
    expect(() => parseExportParams(new URLSearchParams(query))).toThrow()
  })
})
