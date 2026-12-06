"use client"

import * as React from "react"
import type { UserRole } from "@/lib/session"

/**
 * نقشِ کاربر برای صفحه‌های کلاینت. پوسته از قبل `role` را به منو می‌داد
 * (`AppSidebar role=…`)، پس چیز تازه‌ای به مرورگر نمی‌رود؛ فقط همان مقدار
 * یک‌جا در دسترس صفحه‌ها قرار می‌گیرد تا دکمه‌ای که نقش اجازه‌اش را ندارد
 * اصلاً کشیده نشود.
 *
 * ⚠️ این **گارد نیست** — گاردِ واقعی فهرست نقشِ مسیرهای `API` است. این فقط
 * جلوی «دکمه‌ای که هست ولی `403` می‌دهد» را می‌گیرد.
 */
export type SessionInfo = { role: UserRole; lineId: string | null; owner: boolean; preferenceKey?: string }

const SessionContext = React.createContext<SessionInfo | null>(null)

export function SessionProvider({
  value,
  children,
}: {
  value: SessionInfo
  children: React.ReactNode
}) {
  // `value` هر رندرِ سرور تازه ساخته می‌شود ولی محتوایش تا تعویضِ نشست ثابت است
  const memo = React.useMemo(
    () => value,
    [value.role, value.lineId, value.owner, value.preferenceKey], // eslint-disable-line react-hooks/exhaustive-deps
  )
  return <SessionContext value={memo}>{children}</SessionContext>
}

export function useSession(): SessionInfo {
  const value = React.useContext(SessionContext)
  if (!value) throw new Error("useSession باید داخل SessionProvider استفاده شود")
  return value
}

/** آیا نقشِ فعلی در فهرستِ داده‌شده هست — همان شکلِ فهرستِ نقشِ مسیرهای `API` */
export function useCan(...roles: UserRole[]): boolean {
  const { role } = useSession()
  return roles.includes(role)
}
