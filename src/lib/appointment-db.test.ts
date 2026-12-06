import { PgDialect } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"

import { exactAppointmentDuplicateWhere } from "./appointment-db"

const PATIENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const SERVICE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const APPOINTMENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const START = new Date("2026-09-20T09:00:00+03:30")
const END = new Date("2026-09-20T09:30:00+03:30")

function compile(excludeId?: string) {
  const predicate = exactAppointmentDuplicateWhere({
    patientId: PATIENT_ID,
    serviceId: SERVICE_ID,
    start: START,
    end: END,
    excludeId,
  })
  if (!predicate) throw new Error("duplicate predicate was empty")
  return new PgDialect().sqlToQuery(predicate)
}

describe("exactAppointmentDuplicateWhere", () => {
  it("بیمار، خدمت و دو مرز زمان را مستقل از ارائه‌دهنده مقایسه می‌کند", () => {
    const query = compile()
    expect(query.sql).toContain('"appointments"."patient_id"')
    expect(query.sql).toContain('"appointments"."service_id"')
    expect(query.sql).toContain('"appointments"."starts_at"')
    expect(query.sql).toContain('"appointments"."ends_at"')
    expect(query.sql).not.toContain('"appointments"."provider_id"')
    expect(query.params).toEqual(
      expect.arrayContaining([PATIENT_ID, SERVICE_ID, START.toISOString(), END.toISOString()]),
    )
  })

  it("فقط وضعیت‌های اشغال‌کننده را می‌بیند", () => {
    const query = compile()
    expect(query.params).toEqual(
      expect.arrayContaining(["booked", "confirmed", "arrived", "in_visit", "done"]),
    )
    expect(query.params).not.toEqual(expect.arrayContaining(["canceled", "no_show"]))
  })

  it("در ویرایش شناسهٔ خود نوبت را کنار می‌گذارد", () => {
    const query = compile(APPOINTMENT_ID)
    expect(query.sql).toContain('"appointments"."id" <>')
    expect(query.params).toContain(APPOINTMENT_ID)
  })
})
