// تأییدِ مالک در صفحهٔ `/oauth/authorize` → کدِ مجوزِ مهرشده و کوتاه‌عمر.
// فقط **مالک سیستم** با نشستِ انسانی؛ توکن (`ownerOnly`) این‌جا راه ندارد، پس
// یک توکنِ لو‌رفته نمی‌تواند برای خودش اتصالِ تازه بسازد.
import { verify } from "@node-rs/argon2"
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { clientRedirects, issueCode } from "@/lib/oauth"
import { authAttempts } from "@/lib/rate-limit"

const bodySchema = z.object({
  clientId: z.string().min(1).max(4096),
  redirectUri: z.string().min(1).max(2048),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, { error: "code_challenge نامعتبر است" }),
  state: z.string().max(2048).optional(),
  /**
   * رمزِ خودِ مالک، دوباره. همهٔ اتصال‌های ChatGPT یک نشانیِ برگشت دارند، پس
   * لینکِ تأییدِ کسِ دیگر از لینکِ خودِ مالک قابل تشخیص نیست؛ یک کلیکِ نشستِ
   * باز نباید برای دادنِ دسترسیِ کامل کافی باشد (یافتهٔ بازبینی امنیتی).
   */
  password: z.string().min(1, { error: "رمز عبور را وارد کنید" }).max(200),
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  if (!session.uid) return jsonError(403, "این تأیید فقط با حساب مالک انجام می‌شود")

  const attemptKey = `oauth-approve:${session.uid}`
  if (authAttempts.hit(attemptKey, 5, 15 * 60_000)) return jsonError(429, "تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید")
  const [me] = await withTenant(session.tid, (tx) =>
    tx.select({ passwordHash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, session.uid!)).limit(1),
  )
  if (!me || !(await verify(me.passwordHash, body.password))) return jsonError(403, "رمز عبور درست نیست")

  const redirects = clientRedirects(body.clientId)
  if (!redirects || !redirects.includes(body.redirectUri)) return jsonError(400, "کلاینت یا نشانی برگشت نامعتبر است")

  const code = issueCode({
    tid: session.tid,
    uid: session.uid,
    clientId: body.clientId,
    ru: body.redirectUri,
    cc: body.codeChallenge,
  })
  await withTenant(session.tid, (tx) =>
    logAudit(tx, session, {
      action: "create",
      entity: "oauth_grant",
      entityId: null,
      diff: { client: "ChatGPT MCP", redirectHost: new URL(body.redirectUri).hostname },
    }),
  )

  const url = new URL(body.redirectUri)
  url.searchParams.set("code", code)
  if (body.state) url.searchParams.set("state", body.state)
  return NextResponse.json({ redirect: url.toString() })
}, ["management"], true)
