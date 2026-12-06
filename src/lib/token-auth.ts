// لایه احراز هویت توکن بیرونی (CONTRACTS §3) — موازی `withAuth` ولی بدون نشست.
// مسیر بیرونی کوکی ندارد، پس `tenant_id` از خود ردیف توکن می‌آید نه از درخواست.
import { eq } from "drizzle-orm"
import { adminDb, schema, withTenant } from "@/db"
import { hashApiToken, parseBearer, tokenDecision, type ApiTokenScope } from "./api-token"
import { jsonError } from "./api-utils"
import { logAudit } from "./audit"
import { authAttempts, clientIp, tokenUsage } from "./rate-limit"

export type { ApiTokenScope }

/** جایگزین `SessionPayload` برای مسیرهای بیرونی — `tid` همان قرارداد `withTenant` را نگه می‌دارد */
export type TokenContext = {
  tid: string
  tokenId: string
  name: string
}

// مصرف‌کننده بیرونی ماشین است، نه انسان؛ سقف سخاوتمند ولی محدود.
const MAX_PER_MINUTE = 120
const MINUTE_MS = 60_000
// تلاش ناموفق per-IP — لایه دوم دفاعی؛ حدس خودِ توکن ۳۲ بایتی شدنی نیست
const MAX_FAILURES = 30
const FAILURE_WINDOW_MS = 15 * 60_000

/**
 * سطح ثبت `audit` طبق تصمیم مالک (2026-08-08): فقط نوشتن‌ها بعلاوهٔ ردهای احراز هویت.
 * ردها هم throttle می‌شوند (حداکثر یک ردیف در هر پنجره per-توکن) — وگرنه مصرف‌کننده‌ای
 * که با توکن باطل‌شده در حلقهٔ retry افتاده، همان انفجار `audit_logs` را می‌سازد که مالک ردش کرد.
 */
async function auditRejection(tenantId: string, tokenId: string, reason: string) {
  if (authAttempts.hit(`apitoken-denied:${tokenId}`, 1, MINUTE_MS)) return
  await withTenant(tenantId, (tx) =>
    // کاربر انسانی وجود ندارد — `audit_logs.user_id` برای همین nullable است
    logAudit(tx, { tid: tenantId, uid: null }, {
      action: "api_token_denied",
      entity: "api_token",
      entityId: tokenId,
      diff: { reason },
    }),
  )
}

/** پاسخ مستأجری هرگز نباید در میانه راه cache شود */
function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store, private")
  response.headers.set("Vary", "Authorization")
  return response
}

/**
 * احراز هویت توکن بعلاوهٔ چک `scope`، بعد اجرای handler.
 * fail-closed است: توکن ناشناخته، غیرفعال، یا با `scope` دیگر هیچ‌وقت رد نمی‌شود.
 */
export function withToken<Ctx extends object = object>(
  handler: (request: Request, ctx: Ctx & { token: TokenContext }) => Promise<Response>,
  scope: ApiTokenScope,
) {
  return async (request: Request, ctx: Ctx): Promise<Response> => {
    const ip = clientIp(request)
    const failureKey = `apitoken-fail:${ip}`
    // دروازه فقط وقتی معنا دارد که نشانی واقعاً معلوم باشد؛ با `unknown` همهٔ
    // مصرف‌کننده‌ها یک شمارنده مشترک می‌گرفتند و یک مهاجم هر دو را قفل می‌کرد.
    const gated = ip !== "unknown"
    if (gated && authAttempts.over(failureKey, MAX_FAILURES)) {
      return noStore(jsonError(429, "تلاش‌های ناموفق بیش از حد؛ بعداً دوباره امتحان کنید"))
    }
    const fail = () => {
      if (gated) authAttempts.hit(failureKey, MAX_FAILURES, FAILURE_WINDOW_MS)
    }

    // پیشوند و طول همین‌جا چک می‌شود، پس هدر بی‌ربط هرگز به دیتابیس نمی‌رسد
    const raw = parseBearer(request.headers.get("authorization"))
    if (!raw) {
      fail()
      return noStore(jsonError(401, "توکن دسترسی لازم است"))
    }

    // بوت‌استرپ توکن هنوز tenant ندارد پس RLS جلوی کوئری را می‌گیرد —
    // مثل مسیر ورود، تنها جای دیگری که adminDb لازم است.
    const [row] = await adminDb
      .select({
        id: schema.apiTokens.id,
        tenantId: schema.apiTokens.tenantId,
        name: schema.apiTokens.name,
        scope: schema.apiTokens.scope,
        active: schema.apiTokens.active,
      })
      .from(schema.apiTokens)
      .where(eq(schema.apiTokens.tokenHash, hashApiToken(raw)))
      .limit(1)

    const decision = tokenDecision(row, scope)
    if (!decision.ok) {
      fail()
      // مستأجر توکن ناشناخته معلوم نیست، پس ثبتش فقط در لاگ سرور ممکن است
      if (row) await auditRejection(row.tenantId, row.id, decision.reason)
      else console.warn(JSON.stringify({ event: "api_token_unknown", ip }))
      return noStore(jsonError(decision.status, decision.message))
    }

    // شمارندهٔ مصرف بعد از تأیید ساخته می‌شود: کلیدش شناسهٔ ردیف است،
    // پس سیل توکن‌های تصادفی نمی‌تواند حافظه را پر کند.
    if (tokenUsage.hit(`apitoken:${row!.id}`, MAX_PER_MINUTE, MINUTE_MS)) {
      return noStore(jsonError(429, "تعداد درخواست بیش از حد مجاز است"))
    }

    return noStore(
      await handler(request, {
        ...ctx,
        token: { tid: row!.tenantId, tokenId: row!.id, name: row!.name },
      }),
    )
  }
}
