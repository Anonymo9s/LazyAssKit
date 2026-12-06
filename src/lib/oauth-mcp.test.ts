import { createHash } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { checkMcpPath, mcpQuery } from "./mcp"
import { clientRedirects, issueCode, pkceMatches, publicOrigin, readCode, registerClient, seal, unseal } from "./oauth"

beforeAll(() => {
  process.env.SESSION_SECRET ??= "test-only-session-secret-0000000000000000"
})

const REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect"

describe("oauth", () => {
  it("مهر دست‌کاری‌شده یا دامنهٔ دیگر رد می‌شود", () => {
    const token = seal("code", { a: 1 })
    expect(unseal("code", token)).toEqual({ a: 1 })
    expect(unseal("client", token)).toBeNull()
    expect(unseal("code", token.slice(0, -2) + "xx")).toBeNull()
    expect(unseal("code", "garbage")).toBeNull()
  })

  it("فقط نشانی برگشتِ ChatGPT ثبت می‌شود", () => {
    const id = registerClient([REDIRECT])
    expect(id).toMatch(/^vc_/)
    expect(clientRedirects(id)).toEqual([REDIRECT])
    expect(registerClient(["https://evil.example/cb"])).toBeNull()
    expect(registerClient(["http://chatgpt.com/cb"])).toBeNull()
    expect(registerClient([])).toBeNull()
    expect(clientRedirects("vc_forged.sig")).toBeNull()
  })

  it("کد منقضی نمی‌خواند و PKCE باید بخواند", () => {
    const clientId = registerClient([REDIRECT])!
    const verifier = "a".repeat(43)
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const code = issueCode({ tid: "t", uid: "u", clientId, ru: REDIRECT, cc: challenge }, 1_000_000)
    expect(readCode(code, 1_000_000)?.uid).toBe("u")
    expect(readCode(code, 1_000_000 + 121_000)).toBeNull()
    expect(pkceMatches(verifier, challenge)).toBe(true)
    expect(pkceMatches("b".repeat(43), challenge)).toBe(false)
    expect(pkceMatches("short", challenge)).toBe(false)
  })

  it("مبدأ عمومی از Host دلخواه ساخته نمی‌شود", () => {
    const req = (host: string) => new Request("http://x/", { headers: { host } })
    expect(publicOrigin(req("clinic.example.com"))).toBe("https://clinic.example.com")
    expect(publicOrigin(req("localhost:3000"))).toBe("http://localhost:3000")
    expect(publicOrigin(req("evil.example"))).toBe("https://clinic.example.com")
  })
})

describe("mcp path guard", () => {
  it("مسیرهای حساس و پیمایش مسیر بسته‌اند", () => {
    expect(checkMcpPath("/patients", false).ok).toBe(true)
    expect(checkMcpPath("/appointments/123e4567-e89b-12d3-a456-426614174000", true).ok).toBe(true)
    for (const path of ["/users", "/users/x", "/api-tokens", "/auth/login", "/oauth/approve", "/office/sso"]) {
      expect(checkMcpPath(path, false).ok).toBe(false)
    }
    for (const path of ["/../x", "/a//b", "patients", "/a?b=1", "/a b", 5, "/%2e%2e/users"]) {
      expect(checkMcpPath(path, false).ok).toBe(false)
    }
  })

  it("پیامک فقط خواندنی است", () => {
    expect(checkMcpPath("/sms/outbox", false).ok).toBe(true)
    expect(checkMcpPath("/sms/send-queued", true).ok).toBe(false)
    expect(checkMcpPath("/campaigns/abc/send", true).ok).toBe(false)
  })

  it("query فقط مقدار ساده می‌پذیرد", () => {
    expect(mcpQuery({ q: "x y", page: 2, nested: { a: 1 } })).toBe("?q=x+y&page=2")
    expect(mcpQuery(null)).toBe("")
  })
})
