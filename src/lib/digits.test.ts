import { describe, expect, it } from "vitest"
import { patientCreatePrefillFromQuery, storablePhone, toLatinDigits } from "./digits"

describe("patientCreatePrefillFromQuery", () => {
  it("treats a Latin mobile as phone prefill", () => {
    expect(patientCreatePrefillFromQuery("09121234567")).toEqual({
      name: "",
      phone: "09121234567",
    })
  })

  it("treats Persian / Arabic-Indic mobiles as phone, not name (LAZ-30)", () => {
    // `\D` alone would strip these digits and mis-route them into the name field
    expect(patientCreatePrefillFromQuery("۰۹۱۲۱۲۳۴۵۶۷")).toEqual({
      name: "",
      phone: "09121234567",
    })
    expect(patientCreatePrefillFromQuery("٠٩١٢١٢٣٤٥٦٧")).toEqual({
      name: "",
      phone: "09121234567",
    })
  })

  it("normalizes +98 before prefilling phone", () => {
    expect(patientCreatePrefillFromQuery("+989121234567")).toEqual({
      name: "",
      phone: "09121234567",
    })
  })

  it("keeps a short or non-phone query as the name", () => {
    expect(patientCreatePrefillFromQuery("علی رضایی")).toEqual({
      name: "علی رضایی",
      phone: "",
    })
    expect(patientCreatePrefillFromQuery("0912")).toEqual({
      name: "0912",
      phone: "",
    })
  })

  it("trims empty input", () => {
    expect(patientCreatePrefillFromQuery("   ")).toEqual({ name: "", phone: "" })
  })
})

describe("toLatinDigits / storablePhone smoke", () => {
  it("round-trips Persian digits into a storable mobile", () => {
    expect(storablePhone(toLatinDigits("۰۹۱۲۱۲۳۴۵۶۷"))).toBe("09121234567")
  })
})
