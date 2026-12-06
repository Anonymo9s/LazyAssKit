import { PgDialect } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"
import { packageMoneyWindow, packageStillOpen, packageTouchesLine } from "./package-money"
import { packagePaymentCreateSchema } from "./schemas"

const dialect = new PgDialect()
const FROM = new Date("2026-07-23T00:00:00+03:30")
const TO = new Date("2026-08-23T00:00:00+03:30")

describe("packageMoneyWindow", () => {
  it("settles cash on receipt and dated cheques on the due date", () => {
    const query = dialect.sqlToQuery(packageMoneyWindow(FROM, TO))
    expect(query.sql).toContain('"package_payments"."created_at"')
    expect(query.sql).toContain('"package_payments"."due_date" is not null')
    expect(query.sql).toContain('"package_payments"."kind" = \'refund\'')
    expect(query.sql).toContain("not in ('cheque', 'credit')")
    expect(query.sql).toContain("in ('cheque', 'credit')")
    expect(query.params).toEqual(expect.arrayContaining([FROM, TO, "2026-07-23", "2026-08-23"]))
  })
})

describe("package revenue filters", () => {
  it("counts current packages through package items, not the legacy service id join", () => {
    const query = dialect.sqlToQuery(packageTouchesLine("F"))
    expect(query.sql).toContain('"package_items"')
    expect(query.sql).toContain('"packages"."service_id"')
    expect(query.sql).toContain("exists")
    expect(query.params).toContain("F")
  })
  it("measures open commitment against the sale snapshot", () => {
    const query = dialect.sqlToQuery(packageStillOpen())
    expect(query.sql).toContain('"patient_packages"."sessions_used"')
    expect(query.sql).toContain('"patient_packages"."sessions_at_sale"')
    expect(query.sql).toContain('"patient_packages"."canceled_at" is null')
    expect(query.sql).not.toContain("sessions_total")
  })
})

describe("packagePaymentCreateSchema", () => {
  it("accepts an undated cheque and rejects a due date on cash", () => {
    expect(packagePaymentCreateSchema.safeParse({ amount: 10_000, method: "cheque" }).success).toBe(true)
    expect(packagePaymentCreateSchema.safeParse({ amount: 10_000, method: "credit" }).success).toBe(true)
    expect(
      packagePaymentCreateSchema.safeParse({ amount: 10_000, method: "cheque", dueDate: "2026-09-01" }).success,
    ).toBe(true)
    expect(
      packagePaymentCreateSchema.safeParse({ amount: 10_000, method: "pos", dueDate: "2026-09-01" }).success,
    ).toBe(false)
  })
})
