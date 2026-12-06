import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * دست‌به‌دستِ ورود به «دفتر هوشمند» (Owner's Office) — یک کد یک‌بارمصرفِ
 * ۶۰ ثانیه‌ای که فقط برای مالک سیستم صادر می‌شود.
 *
 * چرا نه کوکی مشترک، نه توکن بلندمدت: دفتر روی میزبان جدا (VPS با Docker) و
 * پایگاه‌دادهٔ جدا (SQLite) است. کلینیک فقط «این کاربر همین الان مالک است» را
 * امضا می‌کند؛ دفتر آن را سرور‌به‌سرور بررسی می‌کند، `jti` را می‌سوزاند و
 * نشستِ خودش را می‌سازد. هیچ نشست یا رمز کلینیک به آن‌سو نمی‌رود.
 *
 * قالب همان امضای نشست (`session.ts`): `base64url(json).base64url(hmac)`.
 * طرف دفتر همین قالب را با همان راز می‌خواند (`lib/sso.mjs` در NewGrokBot).
 */
export const OFFICE_SSO_AUDIENCE = "owner-office"
export const OFFICE_SSO_ISSUER = "lazyasskit"
export const OFFICE_SSO_TTL_SECONDS = 60
/**
 * جداسازی دامنهٔ امضا: امضا روی `PREFIX + body` است نه خودِ `body`، پس حتی اگر
 * کسی به اشتباه `SESSION_SECRET` را برای دفتر بگذارد، کدِ دفتر هرگز به‌عنوان
 * کوکی نشست کلینیک معتبر نمی‌شود و برعکس.
 */
export const OFFICE_SSO_SIGN_PREFIX = "office-sso.v1."

export type OfficeSsoClaims = {
  iss: string
  aud: string
  /** شناسهٔ کاربر کلینیک — دفتر می‌تواند به یک `sub` مشخص قفل شود */
  sub: string
  tid: string
  jti: string
  iat: number
  exp: number
}

export type OfficeConfig = {
  origin: string
  secret: string
  /** شناسهٔ کاربر کلینیکی که تنها او اجازهٔ ورود به دفتر را دارد */
  ownerUid: string
}

/**
 * تنظیمات از محیط؛ `null` یعنی دفتر وصل نیست و تب اصلاً نشان داده نمی‌شود.
 * راز کمتر از ۳۲ کاراکتر، رازِ برابر با `SESSION_SECRET`، نبودِ `OFFICE_OWNER_UID`
 * یا مبدأ غیر `https` (جز `localhost`) هم «وصل نیست» حساب می‌شود تا تنظیم
 * نیمه‌کاره به کد بی‌اعتبار یا به ورود مالکِ مستأجر دیگر نرسد.
 */
export function officeConfig(env: Record<string, string | undefined> = process.env): OfficeConfig | null {
  const origin = (env.OFFICE_ORIGIN ?? "").trim().replace(/\/+$/, "")
  const secret = env.OFFICE_SSO_SECRET ?? ""
  const ownerUid = (env.OFFICE_OWNER_UID ?? "").trim()
  if (!origin || secret.length < 32 || !ownerUid) return null
  if (env.SESSION_SECRET && secret === env.SESSION_SECRET) return null
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1"
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null
  if (url.pathname !== "/" || url.search || url.hash) return null
  return { origin, secret, ownerUid }
}

function sign(body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(OFFICE_SSO_SIGN_PREFIX + body).digest()
}

export function issueOfficeCode(
  actor: { uid: string; tid: string },
  secret: string,
  now: number = Date.now(),
): string {
  const iat = Math.floor(now / 1000)
  const claims: OfficeSsoClaims = {
    iss: OFFICE_SSO_ISSUER,
    aud: OFFICE_SSO_AUDIENCE,
    sub: actor.uid,
    tid: actor.tid,
    jti: randomBytes(16).toString("base64url"),
    iat,
    exp: iat + OFFICE_SSO_TTL_SECONDS,
  }
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url")
  return `${body}.${sign(body, secret).toString("base64url")}`
}

/**
 * بررسیِ آینه‌ایِ همان چیزی که دفتر انجام می‌دهد — این‌جا فقط برای تست و
 * تشخیص است؛ کلینیک هرگز کدِ خودش را بازخوانی نمی‌کند.
 */
export function verifyOfficeCode(code: string, secret: string, now: number = Date.now()): OfficeSsoClaims | null {
  const parts = code.split(".")
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!body || !sig) return null
  const expected = Buffer.from(sign(body, secret).toString("base64url"), "utf8")
  const given = Buffer.from(sig, "utf8")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Partial<OfficeSsoClaims>
    if (claims.iss !== OFFICE_SSO_ISSUER || claims.aud !== OFFICE_SSO_AUDIENCE) return null
    if (typeof claims.sub !== "string" || typeof claims.tid !== "string" || typeof claims.jti !== "string") return null
    if (typeof claims.exp !== "number" || typeof claims.iat !== "number") return null
    const seconds = Math.floor(now / 1000)
    if (claims.exp <= seconds || claims.iat > seconds + 5) return null
    return claims as OfficeSsoClaims
  } catch {
    return null
  }
}
