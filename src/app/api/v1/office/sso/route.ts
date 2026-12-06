// صدور کد یک‌بارمصرف ورود به «دفتر هوشمند» — فقط مالک سیستم، فقط نشست انسانی.
import { NextResponse } from "next/server"
import { withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { issueOfficeCode, officeConfig } from "@/lib/office-sso"
import { authAttempts } from "@/lib/rate-limit"

/**
 * `POST` بدون بدنه. پاسخ `{ url, code }`: کلاینت کد را با یک فرم `POST` به
 * `url` (روی مبدأ دفتر) می‌فرستد، نه در `query` — کد در تاریخچه و لاگ نمی‌ماند.
 *
 * چرا `ownerOnly` کافی نیست و `uid` هم می‌خواهیم: توکن `baryon` را خودِ
 * `withAuth` با `ownerOnly` رد می‌کند؛ این خط فقط قرارداد را صریح می‌کند.
 */
export const POST = withAuth(async (request, { session }) => {
  const cfg = officeConfig()
  if (!cfg) return jsonError(503, "دفتر هوشمند در این استقرار تنظیم نشده است", "office_not_configured")
  if (!session.uid) return jsonError(403, "این بخش فقط با نشست انسانی مالک باز می‌شود")
  // مالک هر مستأجر «مالک» است؛ دفتر تک‌اپراتوره فقط برای یک کاربر مشخص است.
  // پیام همان پیامِ ۴۰۳ پیشین است تا وجود یا نبودِ قفل از بیرون تشخیص داده نشود.
  if (session.uid !== cfg.ownerUid) return jsonError(403, "این بخش فقط با نشست انسانی مالک باز می‌شود")
  // ده کد در دقیقه برای یک مالک از کار دستی خیلی بیشتر است و از حلقهٔ صدور کد جلو می‌گیرد
  if (authAttempts.hit(`office-sso:${session.uid}`, 10, 60_000)) {
    const response = jsonError(429, "درخواست ورود بیش از حد؛ یک دقیقه بعد دوباره امتحان کنید")
    response.headers.set("Retry-After", "60")
    return response
  }
  const code = issueOfficeCode({ uid: session.uid, tid: session.tid }, cfg.secret)
  // فقط رخدادِ صدور در حسابرسی می‌ماند — نه کد، نه راز
  await withTenant(session.tid, (tx) =>
    logAudit(tx, session, { action: "issue", entity: "office_sso", diff: { origin: cfg.origin } }),
  )
  return NextResponse.json({ url: `${cfg.origin}/api/sso/redeem`, code })
}, ["management"], true)
