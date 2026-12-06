// منطق خالص توکن API بیرونی (CONTRACTS §3) — بدون دیتابیس، تست‌پذیر.
import { createHash, randomBytes } from "node:crypto"
import type { apiTokenScope } from "@/db/schema"

export type ApiTokenScope = (typeof apiTokenScope.enumValues)[number]

/** پیشوند ثابت تا ابزارهای اسکن راز، توکنِ لو رفته را بشناسند */
export const API_TOKEN_PREFIX = "lak_"

/** توکن خام — فقط یک‌بار هنگام ساخت به مدیر نشان داده می‌شود و دیگر بازیابی نمی‌شود */
export function generateApiToken(): string {
  return API_TOKEN_PREFIX + randomBytes(32).toString("base64url")
}

/**
 * هشِ جستجوپذیر توکن. عمداً `argon2` نیست:
 * توکن ۳۲ بایت تصادفی است (نه رمزِ کم‌آنتروپیِ انسانی)، پس هشِ کند چیزی اضافه نمی‌کند
 * و هشِ نمکی اجازهٔ جستجوی برابری نمی‌دهد — یعنی باید همهٔ ردیف‌ها verify می‌شدند.
 */
export function hashApiToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex")
}

/**
 * مقدار هدر `Authorization` را به توکن خام تبدیل می‌کند؛ نامعتبر یعنی `null`.
 * پیشوند الزامی است تا هدر بی‌ربط پیش از رسیدن به دیتابیس رد شود، و `RFC 7235`
 * می‌گوید نام طرح احراز هویت بی‌تفاوت به بزرگی و کوچکی حروف است.
 * سقف طول: هدر بی‌کران نباید وارد hash شود.
 */
export function parseBearer(header: string | null | undefined): string | null {
  const m = /^Bearer[ \t]+(lak_[A-Za-z0-9_-]{20,256})$/i.exec(header?.trim() ?? "")
  return m ? m[1] : null
}

/**
 * دامنه‌های قطع. خالی است: `reports_ro` دوباره فقط برای گزارش‌های خواندنی باز است.
 * گذاشتن یک دامنه در این مجموعه هم ساختنش را می‌بندد هم توکن‌های موجود را.
 */
export const DISABLED_SCOPES = new Set<ApiTokenScope>()

export const isScopeDisabled = (scope: ApiTokenScope) => DISABLED_SCOPES.has(scope)

export type TokenDecision =
  | { ok: true }
  | { ok: false; status: 401 | 403 | 503; message: string; reason: string }

/**
 * تصمیم دروازهٔ سطح بیرونی. عمداً خالص است تا سه گزارهٔ امنیتی (توکن ناشناخته،
 * توکن غیرفعال، `scope` نامنطبق) تست خودکار داشته باشند و یک refactor بی‌دقت
 * بی‌سروصدا بازشان نکند. پیش‌فرض انکار است.
 */
export function tokenDecision(
  row: { active: boolean; scope: ApiTokenScope } | null | undefined,
  scope: ApiTokenScope,
): TokenDecision {
  // قطع بودن `scope` قبل از هر چیز چک می‌شود: مصرف‌کننده باید «موقتاً قطع» را
  // ببیند، نه «توکنت نامعتبر است» که او را دنبال اشکال‌یابی بیهوده می‌فرستد
  if (isScopeDisabled(scope)) {
    return {
      ok: false,
      status: 503,
      message: "این بخش موقتاً غیرفعال است",
      reason: `scope_disabled:${scope}`,
    }
  }
  if (!row) return { ok: false, status: 401, message: "توکن نامعتبر است", reason: "unknown" }
  if (!row.active) return { ok: false, status: 401, message: "توکن غیرفعال است", reason: "inactive" }
  if (row.scope !== scope) {
    return {
      ok: false,
      status: 403,
      message: "این توکن به این بخش دسترسی ندارد",
      reason: `scope:${row.scope}!=${scope}`,
    }
  }
  return { ok: true }
}
