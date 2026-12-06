import { describe, expect, it } from "vitest"
import { isHumanManager, signSessionToken, verifySessionToken } from "./session"

// راز فقط هنگام امضا خوانده می‌شود، پس ست کردنش اینجا کافی است (حداقل ۳۲ کاراکتر)
process.env.SESSION_SECRET = "test-secret-that-is-long-enough-for-hmac-0123456789"

type Payload = Parameters<typeof signSessionToken>[0]

const payload = (exp: number): Payload => ({
  uid: "11111111-1111-1111-1111-111111111111",
  tid: "22222222-2222-2222-2222-222222222222",
  role: "secretary",
  lineId: null,
  exp,
})

const future = () => Math.floor(Date.now() / 1000) + 3600

describe("session token", () => {
  it("round-trips sign -> verify", () => {
    const original = payload(future())
    expect(verifySessionToken(signSessionToken(original))).toEqual(original)
  })

  it("rejects a tampered payload", () => {
    const [, sig] = signSessionToken(payload(future())).split(".")
    const forged = Buffer.from(JSON.stringify({ ...payload(future()), role: "management" })).toString("base64url")
    expect(verifySessionToken(`${forged}.${sig}`)).toBeNull()
  })

  it("rejects a tampered signature", () => {
    const token = signSessionToken(payload(future()))
    expect(verifySessionToken(`${token.split(".")[0]}.AAAA`)).toBeNull()
  })

  it("rejects an expired token", () => {
    expect(verifySessionToken(signSessionToken(payload(Math.floor(Date.now() / 1000) - 1)))).toBeNull()
  })

  it("rejects malformed input", () => {
    expect(verifySessionToken(undefined)).toBeNull()
    expect(verifySessionToken("garbage")).toBeNull()
  })

  it("rejects extra token segments", () => {
    expect(verifySessionToken(`${signSessionToken(payload(future()))}.junk`)).toBeNull()
  })

  it("rejects a non-canonical base64url signature", () => {
    const [body, sig] = signSessionToken(payload(future())).split(".")
    // همان بایت‌ها با padding — decode یکسان، رشته متفاوت
    expect(verifySessionToken(`${body}.${sig}=`)).toBeNull()
  })
})

describe("isHumanManager", () => {
  it("accepts a real manager", () => {
    expect(isHumanManager({ role: "management", uid: "u1" })).toBe(true)
  })

  it("refuses the baryon token session — نقشِ مدیریت دارد ولی کاربر ندارد", () => {
    expect(isHumanManager({ role: "management", uid: null })).toBe(false)
  })

  it("refuses every other role", () => {
    expect(isHumanManager({ role: "secretary", uid: "u1" })).toBe(false)
    expect(isHumanManager({ role: "sales", uid: "u1" })).toBe(false)
    expect(isHumanManager({ role: "line", uid: "u1" })).toBe(false)
  })
})
