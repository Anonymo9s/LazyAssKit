import { describe, expect, it } from "vitest"
import { formatRialGrouped, parseRialInput } from "@/lib/parse-rial"

describe("parseRialInput", () => {
  it("accepts plain latin digits", () => {
    expect(parseRialInput("1000000")).toBe(1_000_000)
  })

  it("strips commas and Persian thousands separators", () => {
    expect(parseRialInput("1,000,000")).toBe(1_000_000)
    expect(parseRialInput("۱٬۰۰۰٬۰۰۰")).toBe(1_000_000)
  })

  it("accepts Persian digits without separators", () => {
    expect(parseRialInput("۵۰۰۰۰۰۰")).toBe(5_000_000)
  })

  it("strips trailing ریال / rial unit", () => {
    expect(parseRialInput("1,000,000 ریال")).toBe(1_000_000)
    expect(parseRialInput("۱٬۰۰۰٬۰۰۰ ریال")).toBe(1_000_000)
    expect(parseRialInput("1000000 rial")).toBe(1_000_000)
  })

  it("rejects empty, zero, decimal, and garbage", () => {
    expect(parseRialInput("")).toBeNull()
    expect(parseRialInput("0")).toBeNull()
    expect(parseRialInput("5000000.5")).toBeNull()
    expect(parseRialInput("abc")).toBeNull()
  })
})

describe("formatRialGrouped", () => {
  it("formats with Persian digits and ٬", () => {
    expect(formatRialGrouped(1_500_000)).toBe("۱٬۵۰۰٬۰۰۰")
  })
})
