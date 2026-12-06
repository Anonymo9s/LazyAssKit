import { NextResponse } from "next/server"

/**
 * پاسخ سلامت برای `healthCheck` پلتفرم میزبانی.
 * عمداً به دیتابیس دست نمی‌زند: قطع لحظه‌ای دیتابیس نباید باعث ری‌استارت اپ شود
 * (اپ سالم است، وابسته‌اش نیست). سلامت دیتابیس با `npm run db:check` سنجیده می‌شود.
 */
export function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
}
