"use client"

import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"

import { isPathHidden } from "@/lib/hidden-tabs"

/** تب پنهان از منو هم اگر با آدرس باز شود به صفحهٔ اول برمی‌گردد. مالک معاف است. */
export function HiddenTabGuard({ hidden, owner }: { hidden: readonly string[]; owner: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  useEffect(() => {
    if (owner || pathname === "/" || !isPathHidden(pathname, hidden)) return
    router.replace("/")
  }, [hidden, owner, pathname, router])
  return null
}
