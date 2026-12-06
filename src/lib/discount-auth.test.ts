import { describe, expect, it } from "vitest"
import { canGrantDiscount } from "./discount-auth"

describe("canGrantDiscount (LAZ-67)", () => {
  it("allows human manager and secretary", () => {
    expect(canGrantDiscount({ role: "management", uid: "u1" })).toBe(true)
    expect(canGrantDiscount({ role: "secretary", uid: "u2" })).toBe(true)
  })

  it("rejects providers, sales, and baryon/token sessions without uid", () => {
    expect(canGrantDiscount({ role: "provider", uid: "u3" })).toBe(false)
    expect(canGrantDiscount({ role: "line", uid: "u4" })).toBe(false)
    expect(canGrantDiscount({ role: "management", uid: null })).toBe(false)
    expect(canGrantDiscount({ role: "secretary", uid: null })).toBe(false)
  })
})
