import { describe, expect, it } from "vitest"
import { parseCsv, toContactRows } from "./contact-import"

describe("contact import CSV", () => {
  it("keeps only allowed columns and maps Persian gender", () => {
    const csv = [
      "﻿mobile,fullName,gender,ageBand,zone,national_code",
      '09120000001,"Doe, Jane",زن,30-40,Z1,0012345678',
      ",x,male,20,Z2,",
    ].join("\r\n")
    const { rows, skipped, missing } = toContactRows(parseCsv(csv))
    expect(missing).toEqual([])
    expect(skipped).toBe(1)
    expect(rows).toEqual([
      { mobile: "09120000001", fullName: "Doe, Jane", gender: "female", ageBand: "30-40", zone: "Z1", region: null },
    ])
    expect(JSON.stringify(rows)).not.toContain("0012345678")
  })
  it("reports missing required columns", () => {
    expect(toContactRows(parseCsv("mobile,zone\n0912,Z")).missing).toEqual(["gender", "ageBand"])
  })
})
