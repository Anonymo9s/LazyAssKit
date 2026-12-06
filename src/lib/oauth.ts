// OAuth 2.1 کوچکِ خودِ ویشنو برای اتصال `MCP` (ChatGPT) — بدون جدول تازه.
//
// کلاینت و کدِ مجوز هر دو **مهرشده** (`HMAC` با `SESSION_SECRET`) و بی‌حالت‌اند؛
// توکنِ دسترسی یک ردیف عادی `api_tokens` با دامنهٔ `baryon` است، پس ابطالش همان
// دکمهٔ صفحهٔ «توکن‌های API» است و همهٔ گاردهای موجودِ توکن سر جایشان می‌مانند.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

/** فقط `ChatGPT` اجازهٔ برگشتِ کد دارد — کلاینتِ دلخواه ثبت نمی‌شود */
const ALLOWED_REDIRECT_HOSTS = new Set(["chatgpt.com", "chat.openai.com", "platform.openai.com"])
const PUBLIC_HOSTS = new Set(["clinic.example.com", "www.clinic.example.com"])
export const OAUTH_SCOPE = "vishnu"
export const CODE_TTL_SECONDS = 120

function secret(): string {
  const value = process.env.SESSION_SECRET
  if (!value || value.length < 32) throw new Error("SESSION_SECRET تنظیم نشده یا کوتاه است")
  return value
}

const mac = (kind: string, body: string) =>
  createHmac("sha256", secret()).update(`oauth:${kind}:${body}`).digest("base64url")

/** `kind` دامنهٔ مهر را جدا می‌کند تا کدِ مجوز جای شناسهٔ کلاینت (یا نشست) جا زده نشود */
export function seal(kind: string, payload: object): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  return `${body}.${mac(kind, body)}`
}

export function unseal<T>(kind: string, token: string | null | undefined): T | null {
  if (!token || token.length > 4096) return null
  const dot = token.lastIndexOf(".")
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  const given = Buffer.from(token.slice(dot + 1), "utf8")
  const expected = Buffer.from(mac(kind, body), "utf8")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T
  } catch {
    return null
  }
}

export function validRedirectUri(uri: string): boolean {
  try {
    const url = new URL(uri)
    return url.protocol === "https:" && ALLOWED_REDIRECT_HOSTS.has(url.hostname) && !url.hash
  } catch {
    return false
  }
}

const CLIENT_PREFIX = "vc_"

/** ثبتِ پویا: شناسهٔ کلاینت خودش فهرستِ مهرشدهٔ `redirect_uri`هاست */
export function registerClient(redirectUris: unknown): string | null {
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 5) return null
  if (!redirectUris.every((u) => typeof u === "string" && validRedirectUri(u))) return null
  return CLIENT_PREFIX + seal("client", { r: redirectUris })
}

export function clientRedirects(clientId: string | null | undefined): string[] | null {
  if (!clientId?.startsWith(CLIENT_PREFIX)) return null
  return unseal<{ r: string[] }>("client", clientId.slice(CLIENT_PREFIX.length))?.r ?? null
}

export type AuthCode = {
  tid: string
  uid: string
  /** هشِ شناسهٔ کلاینت — خودِ شناسه بلند است */
  cid: string
  ru: string
  cc: string
  exp: number
  /** یکتاییِ کد — دو تأییدِ هم‌ثانیه نباید یک کد بدهند */
  n?: string
}

export const clientDigest = (clientId: string) => createHash("sha256").update(clientId).digest("base64url")

export function issueCode(input: Omit<AuthCode, "exp" | "cid" | "n"> & { clientId: string }, now = Date.now()): string {
  const { clientId, ...rest } = input
  return seal("code", {
    ...rest,
    cid: clientDigest(clientId),
    exp: Math.floor(now / 1000) + CODE_TTL_SECONDS,
    n: randomBytes(9).toString("base64url"),
  })
}

export function readCode(code: string | null | undefined, now = Date.now()): AuthCode | null {
  const payload = unseal<AuthCode>("code", code)
  return payload && payload.exp > Math.floor(now / 1000) ? payload : null
}

/** `PKCE S256` — تنها روشِ پذیرفته */
export function pkceMatches(verifier: string | null | undefined, challenge: string): boolean {
  if (!verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  const digest = Buffer.from(createHash("sha256").update(verifier).digest("base64url"), "utf8")
  const expected = Buffer.from(challenge, "utf8")
  return digest.length === expected.length && timingSafeEqual(digest, expected)
}

/**
 * مبدأ عمومی برای سندهای کشف. `Host` دلخواه پذیرفته نمی‌شود: یا دامنهٔ خودِ
 * کلینیک، یا میزبانِ محلیِ توسعه؛ هر چیز دیگر به دامنهٔ اصلی برمی‌گردد.
 */
export function publicOrigin(request: Request): string {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0].trim()
  if (PUBLIC_HOSTS.has(host)) return `https://${host}`
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`
  return "https://clinic.example.com"
}
