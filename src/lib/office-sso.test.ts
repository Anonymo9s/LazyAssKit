import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  OFFICE_SSO_AUDIENCE,
  OFFICE_SSO_TTL_SECONDS,
  issueOfficeCode,
  officeConfig,
  verifyOfficeCode,
} from "./office-sso"

const secret = "s".repeat(40)
const actor = { uid: "user-1", tid: "tenant-1" }

describe("office SSO handoff code", () => {
  it("round-trips a fresh code with the expected claims", () => {
    const now = 1_800_000_000_000
    const claims = verifyOfficeCode(issueOfficeCode(actor, secret, now), secret, now + 5_000)
    expect(claims).toMatchObject({ aud: OFFICE_SSO_AUDIENCE, sub: "user-1", tid: "tenant-1" })
    expect(claims!.exp - claims!.iat).toBe(OFFICE_SSO_TTL_SECONDS)
    expect(claims!.jti.length).toBeGreaterThan(10)
  })

  it("gives every code a distinct jti", () => {
    const a = verifyOfficeCode(issueOfficeCode(actor, secret), secret)!
    const b = verifyOfficeCode(issueOfficeCode(actor, secret), secret)!
    expect(a.jti).not.toBe(b.jti)
  })

  it("rejects expiry, tampering, wrong secret and malformed input", () => {
    const now = 1_800_000_000_000
    const code = issueOfficeCode(actor, secret, now)
    expect(verifyOfficeCode(code, secret, now + (OFFICE_SSO_TTL_SECONDS + 1) * 1000)).toBeNull()
    expect(verifyOfficeCode(code, "x".repeat(40), now)).toBeNull()
    const [body, sig] = code.split(".")
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), sub: "other" })).toString("base64url")
    expect(verifyOfficeCode(`${forged}.${sig}`, secret, now)).toBeNull()
    expect(verifyOfficeCode("", secret, now)).toBeNull()
    expect(verifyOfficeCode("a.b.c", secret, now)).toBeNull()
  })

  it("treats a half-configured environment as not connected", () => {
    const base = { OFFICE_ORIGIN: "https://office.example.ir", OFFICE_SSO_SECRET: secret, OFFICE_OWNER_UID: "user-1" }
    expect(officeConfig({})).toBeNull()
    expect(officeConfig({ ...base, OFFICE_SSO_SECRET: "short" })).toBeNull()
    expect(officeConfig({ ...base, OFFICE_OWNER_UID: " " })).toBeNull()
    expect(officeConfig({ ...base, SESSION_SECRET: secret })).toBeNull()
    expect(officeConfig({ ...base, OFFICE_ORIGIN: "http://office.example.ir" })).toBeNull()
    expect(officeConfig({ ...base, OFFICE_ORIGIN: "https://office.example.ir/app" })).toBeNull()
    expect(officeConfig({ ...base, OFFICE_ORIGIN: "https://office.example.ir/" })).toEqual({
      origin: "https://office.example.ir",
      secret,
      ownerUid: "user-1",
    })
    expect(officeConfig({ ...base, OFFICE_ORIGIN: "http://localhost:3000" })).not.toBeNull()
  })

  it("never validates as a clinic session token even with the same secret", () => {
    const code = issueOfficeCode(actor, secret)
    const [body, sig] = code.split(".")
    const sessionStyle = createHmac("sha256", secret).update(body).digest("base64url")
    expect(sig).not.toBe(sessionStyle)
  })
})
