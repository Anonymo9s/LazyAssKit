import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { adminDb, schema } from "@/db"
import type { ApiTokenScope } from "./api-token"
import { baryonSession } from "./baryon-auth"
import { sessionRequests } from "./rate-limit"
import { runAsToken } from "./token-context"
import {
  AuthError,
  requireSession,
  refreshSessionAccess,
  type SessionPayload,
  type UserRole,
} from "./session"

/**
 * پاسخ خطا — همیشه `no-store`. هیچ خطایی کش‌کردنی نیست و این تابع در مسیرهای
 * بیرونِ `withAuth` هم (ورود، خروج) استفاده می‌شود.
 */
/**
 * `code` اختیاری است: سیگنالِ پایدار برای کلاینت وقتی رفتار (نه فقط نمایش)
 * به این خطا وابسته است — پیامِ فارسی می‌تواند عوض شود، `code` نه. مثال:
 * `usage_locked` در `consumables-view.tsx`.
 */
export function jsonError(status: number, message: string, code?: string) {
  return NextResponse.json(
    { error: message, ...(code ? { code } : {}) },
    { status, headers: { "Cache-Control": "no-store, private" } },
  )
}

/**
 * ردِ مسیرِ توکن. همان هدرهای `baryon-auth.deny` را می‌گذارد: بدون آن‌ها یک کشِ
 * مشترکِ جلوی اپ می‌تواند این `403` را به نشستِ دیگری سرو کند.
 */
function denyToken(message: string) {
  const response = jsonError(403, message)
  response.headers.set("Cache-Control", "no-store, private")
  response.headers.set("Vary", "Authorization")
  return response
}

/**
 * هیچ پاسخِ مسیرِ `API` نباید کش شود — یک کشِ مشترکِ جلوی اپ وگرنه می‌تواند
 * پاسخِ یک نشست را به نشستِ دیگری سرو کند.
 *
 * **یک‌جا برای کل ریپو، نه per-مسیر:** `GET`ها هدر را دستی می‌گذاشتند ولی هیچ‌کدام
 * از هجده مسیرِ `201` نمی‌گذاشت — و پاسخ `POST /leads/:id/convert` کلِ ردیفِ
 * بیمار (نام، تلفن، کد پرونده) را برمی‌گرداند. هدرِ از قبل نشسته دست نمی‌خورد،
 * پس `Vary: Authorization` مسیرِ توکن سرِ جایش می‌ماند.
 */
function sealCache(response: Response, vary: string): Response {
  if (!response.headers.has("Cache-Control")) {
    response.headers.set("Cache-Control", "no-store, private")
  }
  if (!response.headers.has("Vary")) response.headers.set("Vary", vary)
  return response
}

/**
 * سقفِ نرخِ نشستِ واردشده. عددش عمداً خیلی بالاتر از کارِ دستیِ یک کاربر است
 * (تایپ در جست‌وجو با `debounce`ِ ۳۰۰ میلی‌ثانیه‌ای حداکثر سه درخواست در ثانیه
 * می‌دهد) و خیلی پایین‌تر از حلقه‌ای که می‌خواهد کلِ بانک را صفحه‌به‌صفحه بردارد.
 */
const MAX_REQUESTS_PER_MINUTE = 300
const MINUTE_MS = 60_000

/**
 * خطای قابل‌تبدیل به پاسخ HTTP.
 * الگو: از داخل `withTenant` هرگز Response خطا برنگردانید — تراکنش commit می‌شود.
 * به‌جایش این خطا را throw کنید تا rollback شود و بیرون به پاسخ تبدیل شود.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message)
    this.name = "HttpError"
  }
}

const DEFAULT_PAGE_SIZE = 25
const MAX_PAGE_SIZE = 100
// بدون سقف، `?page=1e21` مستقیم به offset پستگرس می‌رفت و 500 می‌داد
const MAX_PAGE = 1_000_000

/**
 * سقفِ عددیِ یک پارامترِ دلخواه — برای مسیرهایی که صفحه‌بندیِ استاندارد ندارند
 * (مثل صفِ «تماس‌های بازاریابی» که صف است نه فهرست).
 *
 * ⚠️ `Math.trunc` به همان دلیلِ `parsePaging`: بدونش `?x=50.7` به
 * `limit 50.7` می‌رسد و پستگرس `500`ِ **بی‌بدنه** می‌دهد. با اجرا دیده شد،
 * نه با خواندنِ کد.
 * ⚠️ `|| fallback` تنها چیزی است که `NaN` را می‌گیرد، و `drizzle` بندِ
 * `LIMIT` را برای `NaN` **اصلاً نمی‌سازد** — یعنی کوئری بی‌سقف می‌شود.
 * عوض‌کردنش به `??` این را باز می‌کند.
 */
export function parseLimit(
  params: URLSearchParams,
  name: string,
  fallback: number,
  max: number,
): number {
  return Math.min(max, Math.max(fallback, Math.trunc(Number(params.get(name))) || fallback))
}

/** `page`/`pageSize` استاندارد لیست‌ها؛ ورودی نامعتبر به پیش‌فرض برمی‌گردد */
export function parsePaging(params: URLSearchParams) {
  const page = Math.min(MAX_PAGE, Math.max(1, Math.trunc(Number(params.get("page"))) || 1))
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(Number(params.get("pageSize"))) || DEFAULT_PAGE_SIZE),
  )
  return { page, pageSize, offset: (page - 1) * pageSize }
}

/**
 * احراز هویت را انجام می‌دهد و session را کنار context مسیر به handler می‌دهد.
 * `Ctx` برای مسیرهای داینامیک است، مثلاً `withAuth<{ params: Promise<{ id: string }> }>(...)`.
 */
export function withAuth<Ctx extends object = object>(
  handler: (request: Request, ctx: Ctx & { session: SessionPayload }) => Promise<Response>,
  roles?: UserRole[],
  /** فقط مالک سیستم (ساخت کاربر، توکن API) */
  ownerOnly = false,
  /**
   * دامنه‌های توکنی که **علاوه بر** `baryon` این مسیر را باز می‌کنند (v1.41).
   * از v1.50 فقط `pull-replies` توکن `sms_cron` را می‌پذیرد. صف یادآوری و پیگیری
   * این توکن را نمی‌گیرند. بقیهٔ مسیرها دست‌نخورده فقط `baryon` را می‌پذیرند.
   */
  tokenScopes: ApiTokenScope[] = [],
) {
  return async (request: Request, ctx: Ctx): Promise<Response> => {
    // مسیر توکن `baryon` اول امتحان می‌شود چون کوکی ندارد و `requireSession`
    // مستقیم `401` می‌دهد. دستیار همان دسترسی مدیریت را می‌گیرد (تصمیم مالک).
    const viaToken = await baryonSession(request, ["baryon", ...tokenScopes])
    if (viaToken) {
      if (viaToken.error) return viaToken.error
      // توکن سطح `management` می‌گیرد، ولی **مالک سیستم نیست**: ساخت کاربر و
      // ساخت توکن بیرون می‌ماند، وگرنه یک توکن لو‌رفته توکن تازه می‌سازد و
      // ابطالِ توکن اول هم دسترسی را نمی‌بندد — افشا برگشت‌ناپذیر می‌شود.
      if (ownerOnly) return denyToken("این بخش فقط در اختیار مالک سیستم است")
      // فهرست نقش‌ها هم مثل مسیر کوکی اعمال می‌شود؛ امروز همهٔ فهرست‌ها
      // `management` دارند، پس رفتار دستیار عوض نمی‌شود — گاردِ فردا است
      if (roles?.length && !roles.includes(viaToken.session.role)) {
        return denyToken("دسترسی لازم را ندارید")
      }
      // سقفِ نرخِ توکن جای دیگری است (`tokenUsage` در `baryon-auth`)، پس اینجا
      // فقط مهر کش می‌خورد
      const tokenSession = viaToken.session
      return sealCache(
        await runAsToken({ id: tokenSession.tokenId, name: tokenSession.tokenName }, () => handler(request, { ...ctx, session: tokenSession })),
        "Authorization",
      )
    }

    let session: SessionPayload
    try {
      session = await requireSession()
      if (!session.uid) throw new AuthError(401, "نشست انسانی معتبر نیست")
      const [user] = await adminDb.select({
        id: schema.users.id, tenantId: schema.users.tenantId, active: schema.users.active,
        role: schema.users.role, lineId: schema.users.lineId, isOwner: schema.users.isOwner,
      }).from(schema.users).where(and(eq(schema.users.id, session.uid!), eq(schema.users.tenantId, session.tid))).limit(1)
        // قطعیِ پایگاه داده اینجا `500`ِ بی‌معنی می‌داد و `readiness` هم هرگز به `503` نمی‌رسید
        .catch((error: unknown) => {
          console.error(JSON.stringify({ event: "auth_user_check_failed", error: (error as Error)?.name }))
          throw new HttpError(503, "سامانه موقتاً در دسترس نیست؛ کمی بعد دوباره امتحان کنید")
        })
      session = refreshSessionAccess(session, user)
      if (roles?.length && !roles.includes(session.role)) throw new AuthError(403, "دسترسی لازم را ندارید")
      if (ownerOnly && (session.role !== "management" || !session.owner)) throw new AuthError(403, "این بخش فقط در اختیار مالک سیستم است")
    } catch (error) {
      if (error instanceof AuthError || error instanceof HttpError) {
        return sealCache(jsonError(error.status, error.message), "Cookie")
      }
      throw error
    }

    // شمارش **بعد از** احراز هویت: کلید شناسهٔ کاربر است و کاربرِ ناشناس نباید
    // بتواند کلید بسازد. نشستِ بی‌`uid` فقط مسیرِ توکن است که بالاتر برگشته
    if (session.uid && sessionRequests.hit(`api:${session.uid}`, MAX_REQUESTS_PER_MINUTE, MINUTE_MS)) {
      const response = sealCache(jsonError(429, "تعداد درخواست بیش از حد مجاز است"), "Cookie")
      response.headers.set("Retry-After", "60")
      return response
    }
    return sealCache(await handler(request, { ...ctx, session }), "Cookie")
  }
}
