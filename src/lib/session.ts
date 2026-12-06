import { createHmac, timingSafeEqual } from "node:crypto"
import type { userRole } from "@/db/schema"

export type UserRole = (typeof userRole.enumValues)[number]

export type SessionPayload = {
  /** خالی فقط برای نشست ساختگیِ توکن `baryon` — کاربر انسانی پشتش نیست */
  uid: string | null
  tid: string
  role: UserRole
  lineId: string | null
  /** مالک سیستم — تنها کسی که کاربر می‌سازد و توکن API می‌دهد */
  owner?: boolean
  /** unix seconds */
  exp: number
}

// پیشوند __Host- کوکی را به same-origin + Secure + Path=/ قفل می‌کند؛
// در dev بدون HTTPS کار نمی‌کند، پس فقط در production اعمال می‌شود.
export const SESSION_COOKIE =
  process.env.NODE_ENV === "production" ? "__Host-lak_session" : "lak_session"
const TTL_SECONDS = 60 * 60 * 12

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message)
    this.name = "AuthError"
  }
}

export type LiveUserAccess = {
  id: string; tenantId: string; active: boolean; role: UserRole;
  lineId: string | null; isOwner: boolean
}

/** Signed cookies identify a session; current database state grants access. */
export function refreshSessionAccess(session: SessionPayload, user: LiveUserAccess | null | undefined): SessionPayload {
  if (!session.uid || !user?.active || user.id !== session.uid || user.tenantId !== session.tid) {
    throw new AuthError(401, "حساب کاربری معتبر نیست یا غیرفعال شده است؛ دوباره وارد شوید")
  }
  return { ...session, role: user.role, lineId: user.lineId, owner: user.isOwner }
}

let cachedSecret: string | undefined

/** راز تنبل خوانده می‌شود تا build بدون متغیر محیطی هم موفق باشد */
function getSecret(): string {
  if (cachedSecret) return cachedSecret
  const secret = process.env.SESSION_SECRET
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET تنظیم نشده یا کوتاه‌تر از ۳۲ کاراکتر است")
  }
  cachedSecret = secret
  return secret
}

function sign(body: string): Buffer {
  return createHmac("sha256", getSecret()).update(body).digest()
}

export function signSessionToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${body}.${sign(body).toString("base64url")}`
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  const parts = token?.split(".") ?? []
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!body || !sig) return null

  // مقایسه روی رشته canonical انجام می‌شود، نه بایت‌های decode شده —
  // در غیر این صورت base64url غیر canonical هم پذیرفته می‌شد.
  const expected = Buffer.from(sign(body).toString("base64url"), "utf8")
  const given = Buffer.from(sig, "utf8")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as SessionPayload
    return payload.exp > Math.floor(Date.now() / 1000) ? payload : null
  } catch {
    return null
  }
}

/** آبجکت آماده برای `cookieStore.set(...)` */
export function createSessionCookie(payload: Omit<SessionPayload, "exp">) {
  return {
    name: SESSION_COOKIE,
    value: signSessionToken({ ...payload, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS }),
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: TTL_SECONDS,
  }
}

export async function getSession(): Promise<SessionPayload | null> {
  // ایمپورت داینامیک تا `proxy.ts` و تست‌ها به next/headers وابسته نشوند
  const { cookies } = await import("next/headers")
  const store = await cookies()
  return verifySessionToken(store.get(SESSION_COOKIE)?.value)
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession()
  if (!session) throw new AuthError(401, "ابتدا وارد حساب کاربری شوید")
  return session
}

export async function requireRole(...roles: UserRole[]): Promise<SessionPayload> {
  const session = await requireSession()
  if (!roles.includes(session.role)) throw new AuthError(403, "دسترسی لازم را ندارید")
  return session
}

/**
 * «مدیرِ **انسانی**» — نقش `management` که کاربرِ واقعی پشتش باشد.
 *
 * چرا جدا از `role === "management"`: توکن `baryon` هم نشستِ `management`
 * می‌گیرد، ولی بعضی قاعده‌ها نقش نیستند، **پاسخ‌گویی**اند. نمونهٔ زنده‌اش
 * تأییدِ خدمتِ روزهای گذشته است: قاعده می‌گوید عقب‌ماندگیِ منشی با یک تأییدِ
 * دیرهنگام پاک نشود و کسی آگاهانه مسئولیتش را بپذیرد — و دستیارِ خودکار کسی
 * نیست که مسئولیت بپذیرد. نشستِ توکن `uid` ندارد، پس همان تنها نشانهٔ لازم است.
 */
export function isHumanManager(session: Pick<SessionPayload, "role" | "uid">): boolean {
  return session.role === "management" && session.uid !== null
}

/**
 * فقط مالک سیستم: ساخت کاربر و توکن API.
 * نبودِ فیلد در کوکی‌های قدیمی یعنی «مالک نیست» — پیش‌فرض انکار.
 */
export async function requireOwner(): Promise<SessionPayload> {
  const session = await requireRole("management")
  if (!session.owner) throw new AuthError(403, "این بخش فقط در اختیار مالک سیستم است")
  return session
}
