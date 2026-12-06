// نقطهٔ توکنِ `OAuth`: کدِ مجوز + `PKCE` → توکنِ دسترسی.
//
// توکنِ دسترسی یک ردیفِ عادی `api_tokens` با دامنهٔ `baryon` است: همان گاردها،
// همان سقفِ نرخ، و ابطال از صفحهٔ «توکن‌های API». هر اتصالِ تازه توکن‌های
// قبلیِ «ChatGPT MCP» را غیرفعال می‌کند تا فقط یک اتصالِ زنده بماند.
import { and, desc, eq, inArray, isNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { generateApiToken, hashApiToken } from "@/lib/api-token"
import { logAudit } from "@/lib/audit"
import { OAUTH_SCOPE, clientDigest, clientRedirects, pkceMatches, readCode } from "@/lib/oauth"
import { authAttempts, clientIp } from "@/lib/rate-limit"

const tokens = schema.apiTokens
const TOKEN_NAME = "ChatGPT MCP"

/**
 * کدِ مصرف‌شده — کد بی‌حالت است، پس یک‌بارمصرفی‌اش همین‌جا نگه داشته می‌شود.
 * ponytail: حافظهٔ همین پردازه؛ با بیش از یک نمونهٔ برنامه باید به جدول برود
 * (تا آن روز `PKCE` و عمرِ دودقیقه‌ای جلوی بازپخش را می‌گیرند).
 */
const usedCodes = new Map<string, number>()

function fail(error: string, description: string, status = 400) {
  return NextResponse.json(
    { error, error_description: description },
    { status, headers: { "Cache-Control": "no-store" } },
  )
}

export async function POST(request: Request) {
  // نقطهٔ صدورِ اعتبار — همان سقفِ تلاشِ مسیرهای ورود، به ازای نشانی
  const ip = clientIp(request)
  if (ip !== "unknown" && authAttempts.hit(`oauth-token:${ip}`, 30, 15 * 60_000)) {
    return fail("slow_down", "too many requests", 429)
  }
  const type = request.headers.get("content-type") ?? ""
  const form = type.includes("application/json")
    ? new URLSearchParams(
        Object.entries(((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>).map(
          ([k, v]) => [k, String(v)] as [string, string],
        ),
      )
    : new URLSearchParams(await request.text().catch(() => ""))

  if (form.get("grant_type") !== "authorization_code") {
    return fail("unsupported_grant_type", "only authorization_code is supported")
  }
  const rawCode = form.get("code")
  const code = readCode(rawCode)
  const clientId = form.get("client_id")
  if (!code || !rawCode) return fail("invalid_grant", "code is invalid or expired")
  if (!clientId || !clientRedirects(clientId) || clientDigest(clientId) !== code.cid) {
    return fail("invalid_client", "client does not match the code")
  }
  if (form.get("redirect_uri") !== code.ru) return fail("invalid_grant", "redirect_uri mismatch")
  if (!pkceMatches(form.get("code_verifier"), code.cc)) return fail("invalid_grant", "PKCE verification failed")

  const now = Math.floor(Date.now() / 1000)
  for (const [key, exp] of usedCodes) if (exp <= now) usedCodes.delete(key)
  if (usedCodes.has(rawCode)) return fail("invalid_grant", "code already used")
  usedCodes.set(rawCode, code.exp)

  const raw = generateApiToken()
  const actor = { tid: code.tid, uid: code.uid }
  const ok = await withTenant(code.tid, async (tx) => {
    // صادرکنندهٔ کد باید هنوز مالکِ فعالِ همین مستأجر باشد
    const [owner] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.id, code.uid), eq(schema.users.active, true), eq(schema.users.isOwner, true)))
      .limit(1)
    if (!owner) return false
    const retired = await tx
      .update(tokens)
      .set({ active: false, updatedAt: new Date() })
      // فقط همان نام و دامنهٔ دقیق — توکنِ دستیِ هم‌پیشوند دست نمی‌خورد
      .where(and(eq(tokens.name, TOKEN_NAME), eq(tokens.scope, "baryon"), eq(tokens.active, true)))
      .returning({ id: tokens.id })
    const [inserted] = await tx
      .insert(tokens)
      .values({ tenantId: code.tid, name: TOKEN_NAME, tokenHash: hashApiToken(raw), scope: "baryon" })
      .returning({ id: tokens.id })
    // جفت‌سازیِ تلگرام با اتصالِ تازه می‌ماند (۲۰۲۶-۱۰-۰۶): هر «Refresh»ِ ChatGPT که
    // OAuth تازه بزند توکن را عوض می‌کند و تا این‌جا جفتِ مالک را بی‌صدا می‌کُشت.
    // همان مالک همین الان با رمزش رضایت داده، پس فقط جفتِ تأییدشدهٔ **خودش** منتقل
    // می‌شود؛ جفتِ نیمه‌کاره و اشتراک‌ها باطل می‌شوند. پیام‌های قبلی با کلیدِ توکنِ قبلی
    // رمز شده‌اند و جابه‌جا نمی‌شوند (۲۴ ساعته منقضی می‌شوند).
    // «قبلی» یعنی هر توکنِ غیرفعالِ همین نام، نه فقط همین تراکنش: جفتی که با یک
    // اتصالِ دوبارهٔ قبلی جا مانده بود هم با ورودِ بعدی برمی‌گردد.
    const P = schema.telegramPairings
    const oldTokens = (await tx.select({ id: tokens.id }).from(tokens)
      .where(and(eq(tokens.name, TOKEN_NAME), eq(tokens.scope, "baryon"), eq(tokens.active, false)))).map((r) => r.id)
    let carried: string | null = null
    let revokedPairings = 0
    if (oldTokens.length) {
      const live = await tx.select({ id: P.id, confirmedAt: P.confirmedAt, approvedBy: P.approvedBy }).from(P)
        .where(and(inArray(P.tokenId, oldTokens), isNull(P.revokedAt))).orderBy(desc(P.confirmedAt)).for("update")
      const keep = live.find((x) => x.confirmedAt && x.approvedBy === code.uid)
      const drop = live.filter((x) => x !== keep).map((x) => x.id)
      if (drop.length) {
        await tx.update(P).set({ revokedAt: new Date(), challengeHash: null }).where(inArray(P.id, drop))
        await tx.update(schema.telegramDeliveries).set({ status: "cancelled", lastReason: "token_replaced" })
          .where(and(inArray(schema.telegramDeliveries.pairingId, drop), eq(schema.telegramDeliveries.status, "pending")))
      }
      revokedPairings = drop.length
      if (keep) {
        await tx.update(P).set({ tokenId: inserted.id }).where(eq(P.id, keep.id))
        carried = keep.id
      }
      await tx.update(schema.mcpEventSubscriptions).set({ active: false, updatedAt: new Date() })
        .where(inArray(schema.mcpEventSubscriptions.tokenId, oldTokens))
    }
    // فقط نام و دامنه در حسابرسی — نه توکن، نه هشش
    await logAudit(tx, actor, {
      action: "create",
      entity: "api_token",
      entityId: inserted.id,
      diff: { name: TOKEN_NAME, scope: "baryon", via: "oauth", retired: retired.length, telegramPairingCarried: carried, telegramPairingsRevoked: revokedPairings },
    })
    return true
  })
  if (!ok) return fail("invalid_grant", "owner account is no longer active")

  return NextResponse.json(
    { access_token: raw, token_type: "Bearer", scope: OAUTH_SCOPE },
    { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
  )
}
