import { cache } from "react"
import { redirect } from "next/navigation"
import { eq } from "drizzle-orm"

import { schema, withTenant } from "@/db"
import { getSession, refreshSessionAccess, AuthError } from "@/lib/session"
import type { UserRole } from "@/lib/session"

export type CurrentUser = {
  tenantId: string
  id: string | null
  name: string
  role: UserRole
  lineId: string | null
  /** مالک سیستم — کاربران و توکن‌های API فقط برای او دیده می‌شوند */
  owner: boolean
  /** تب‌هایی که مالک برای این کاربر پنهان کرده — فقط منو */
  hiddenTabs: string[]
}

/**
 * کاربر واردشده برای صفحه‌های سرور (نام در نشست نیست — فقط شناسه و نقش).
 * `cache` نتیجه را در یک درخواست به اشتراک می‌گذارد، پس layout و page با هم
 * فقط یک کوئری می‌زنند.
 */
export const currentUser = cache(async (): Promise<CurrentUser> => {
  const session = await getSession()
  if (!session) redirect("/login")
  // نشست صفحه‌ها همیشه کاربر انسانی دارد؛ `uid` خالی فقط در مسیر توکن `baryon`
  // پیش می‌آید که اصلاً صفحه رندر نمی‌کند
  const [row] = session.uid
    ? await withTenant(session.tid, (tx) =>
        tx
          .select({ id: schema.users.id, name: schema.users.name, tenantId: schema.users.tenantId,
            active: schema.users.active, role: schema.users.role, lineId: schema.users.lineId, isOwner: schema.users.isOwner,
            hiddenTabs: schema.users.hiddenTabs })
          .from(schema.users)
          .where(eq(schema.users.id, session.uid!))
          .limit(1),
      )
    : []
  try {
    const live = refreshSessionAccess(session, row)
    const hiddenTabs = Array.isArray(row!.hiddenTabs) ? (row!.hiddenTabs as unknown[]).filter((t): t is string => typeof t === "string") : []
    return { tenantId: live.tid, id: live.uid, name: row!.name, role: live.role, lineId: live.lineId, owner: live.owner === true, hiddenTabs }
  } catch (error) {
    if (error instanceof AuthError) redirect("/login")
    throw error
  }
})

/**
 * گاردِ نقشِ **سمت سرور** برای صفحه‌ها — پنهان‌کردن لینک در منو کافی نیست.
 * `redirect` می‌کند نه `403`، چون کاربرِ واردشده باید جایی برود، نه صفحهٔ خطا
 * ببیند. گاردِ واقعیِ داده همان فهرست نقشِ مسیرهای `API` است؛ این فقط پوستهٔ
 * صفحه را هم می‌بندد. الگوی مرجع: `users/layout.tsx`.
 */
export async function requirePageRole(...roles: UserRole[]): Promise<CurrentUser> {
  const user = await currentUser()
  if (!roles.includes(user.role)) redirect("/")
  return user
}
