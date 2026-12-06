// دروازهٔ توکن «دسترسی کامل» حالت Baryon (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
//
// ⚠️ برخلاف `scope`های `magazine` و `reports_ro` که فقط چند مسیر بیرونیِ مشخص را
// باز می‌کنند، این توکن **همهٔ** مسیرهای داخلی را با سطح `management` باز می‌کند —
// یعنی عملاً هم‌ارز رمز مدیر است. لو رفتنش یعنی دسترسی کامل به پرونده و پول.
// به همین دلیل: نشستِ ساختگی‌اش `uid` ندارد، پس هر ردیف `audit` با `user_id`
// خالی ثبت می‌شود و کار دستیار از کار انسان قابل تفکیک است.
// تنها استثنا: مسیرهای `ownerOnly` (ساخت کاربر، ساخت توکن) بسته‌اند تا افشا
// برگشت‌پذیر بماند — یعنی ابطال توکن واقعاً دسترسی را ببندد.
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"

import { adminDb, schema } from "@/db"
import { hashApiToken, parseBearer, tokenDecision, type ApiTokenScope } from "./api-token"
import { authAttempts, clientIp, tokenUsage } from "./rate-limit"
import type { SessionPayload } from "./session"

const MAX_PER_MINUTE = 120
const MINUTE_MS = 60_000
const MAX_FAILURES = 30
const FAILURE_WINDOW_MS = 15 * 60_000

function deny(status: number, message: string): Response {
  const response = NextResponse.json({ error: message }, { status })
  response.headers.set("Cache-Control", "no-store, private")
  response.headers.set("Vary", "Authorization")
  return response
}

export type BaryonSession = SessionPayload & { tokenId: string; tokenName: string }
export type BaryonAuth = { error: Response; session?: never } | { error?: never; session: BaryonSession }

/**
 * `null` یعنی هدر توکنی در کار نبود — صداکننده باید مسیر نشست عادی را برود.
 * غیر `null` یعنی تصمیم گرفته شده: یا نشست ساختگی، یا پاسخ رد.
 */
export async function baryonSession(
  request: Request,
  /**
   * دامنه‌های پذیرفتنیِ همین مسیر (v1.41). پیش‌فرض فقط `baryon` است تا رفتار
   * شصت‌وچند مسیر دیگر تکان نخورد؛ مسیرهای پیامک `sms_cron` را هم می‌پذیرند.
   */
  scopes: ApiTokenScope[] = ["baryon"],
): Promise<BaryonAuth | null> {
  const raw = parseBearer(request.headers.get("authorization"))
  if (!raw) return null

  const ip = clientIp(request)
  const failureKey = `baryon-fail:${ip}`
  // با نشانی نامعلوم، همهٔ مصرف‌کننده‌ها یک شمارندهٔ مشترک می‌گرفتند و یک مهاجم
  // می‌توانست همه را قفل کند — پس دروازه فقط با نشانی واقعی اعمال می‌شود
  const gated = ip !== "unknown"
  if (gated && authAttempts.over(failureKey, MAX_FAILURES)) {
    return { error: deny(429, "تلاش‌های ناموفق بیش از حد؛ بعداً دوباره امتحان کنید") }
  }

  const [row] = await adminDb
    .select({
      id: schema.apiTokens.id,
      tenantId: schema.apiTokens.tenantId,
      scope: schema.apiTokens.scope,
      name: schema.apiTokens.name,
      active: schema.apiTokens.active,
    })
    .from(schema.apiTokens)
    .where(eq(schema.apiTokens.tokenHash, hashApiToken(raw)))
    .limit(1)

  // اولین دامنه‌ای که می‌خواند برنده است؛ اگر هیچ‌کدام نخواند، **پیامِ آخرین**
  // تصمیم برمی‌گردد (نه پیامِ عمومی)، تا «توکن غیرفعال» و «دامنهٔ اشتباه» هنوز
  // از هم قابل تشخیص باشند
  let decision = tokenDecision(row, scopes[0])
  for (const scope of scopes.slice(1)) {
    if (decision.ok) break
    decision = tokenDecision(row, scope)
  }
  if (!decision.ok) {
    if (gated) authAttempts.hit(failureKey, MAX_FAILURES, FAILURE_WINDOW_MS)
    return { error: deny(decision.status, decision.message) }
  }

  if (tokenUsage.hit(`baryon:${row!.id}`, MAX_PER_MINUTE, MINUTE_MS)) {
    return { error: deny(429, "تعداد درخواست بیش از حد مجاز است") }
  }

  return {
    session: {
      tokenId: row!.id,
      tokenName: row!.name,
      uid: null,
      tid: row!.tenantId,
      role: "management",
      lineId: null,
      // «دسترسی کامل» یعنی کارِ روزمرهٔ مدیر، **نه** مالکیت سیستم: ساخت کاربر و
      // ساخت توکن بیرون می‌ماند (`withAuth` روی `ownerOnly` رد می‌کند)
      owner: false,
      // نشست ساختگی است و هرگز امضا/ذخیره نمی‌شود؛ `exp` فقط شکل نوع را کامل می‌کند
      exp: Math.floor(Date.now() / 1000) + 60,
    },
  }
}
