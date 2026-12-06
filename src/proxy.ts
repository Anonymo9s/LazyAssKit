import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session"

export function proxy(request: NextRequest) {
  // مسیرهای API خودشان با requireSession محافظت می‌شوند — اینجا فقط رد می‌شوند
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next()

  if (verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next()

  const url = request.nextUrl.clone()
  // فقط صفحهٔ تأییدِ `OAuth` مقصدش را نگه می‌دارد: بدون آن، مالکِ واردنشده بعد
  // از ورود به داشبورد می‌رسید و اتصالِ ChatGPT نیمه‌کاره می‌ماند
  const next = url.pathname === "/oauth/authorize" ? url.pathname + url.search : null
  url.pathname = "/login"
  url.search = next ? `?next=${encodeURIComponent(next)}` : ""
  return NextResponse.redirect(url)
}

export const config = {
  matcher: [
    // همه مسیرها جز فایل‌های استاتیک، صفحه ورود و مسیرهای احراز هویت
    // پسوندها فقط در ریشه مستثنا هستند ([^/]+) — مسیر عمقی مثل /reports/x.xml محافظت می‌ماند؛
    // js/json/webmanifest/woff2 برای PWA (Serwist) لازم‌اند
    // `.well-known/` سندهای کشفِ `OAuth` (اتصال `MCP`) است و باید بی‌نشست خوانده شود
    "/((?!_next/|\\.well-known/|favicon\\.ico|login$|survey/|api/v1/auth/|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|js|json|webmanifest|woff2)$).*)",
  ],
}
