import { Suspense } from "react"
import { currentUser } from "@/lib/current-user"
import { ConsentView } from "./consent-view"

/**
 * صفحهٔ تأییدِ اتصالِ `MCP` (ChatGPT). فقط **مالک سیستم** می‌تواند تأیید کند؛
 * بقیه فقط پیام می‌بینند. گاردِ واقعی `POST /api/v1/oauth/approve` است.
 */
export default async function OAuthAuthorizePage() {
  const user = await currentUser()
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-5" dir="rtl">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6">
        {user.owner ? (
          <Suspense>
            <ConsentView ownerName={user.name} />
          </Suspense>
        ) : (
          <p className="text-sm text-muted-foreground">اتصال دستیار بیرونی فقط با حساب مالک سیستم تأیید می‌شود.</p>
        )}
      </div>
    </main>
  )
}
