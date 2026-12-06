import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { withTenant } from "@/db"
import { logAudit } from "@/lib/audit"
import { SESSION_COOKIE, getSession } from "@/lib/session"

export async function POST() {
  // ردِ خروج (فاز ۵) — نشستِ معتبر پیش از پاک‌شدن کوکی خوانده می‌شود
  const session = await getSession()
  if (session?.uid)
    await withTenant(session.tid, (tx) =>
      logAudit(tx, session, { action: "logout", entity: "user", entityId: session.uid }),
    ).catch(() => {})
  const store = await cookies()
  store.delete(SESSION_COOKIE)
  // پاسخِ حذفِ کوکی هم کش‌شدنی نیست — کشِ مشترک وگرنه می‌تواند نشستِ دیگری را
  // بی‌دلیل ببندد
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store, private" } })
}
