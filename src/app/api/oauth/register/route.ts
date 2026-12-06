// RFC 7591 — ثبتِ پویای کلاینت، **بی‌حالت**: شناسهٔ کلاینت همان فهرستِ مهرشدهٔ
// `redirect_uri`هاست و چیزی در پایگاه داده نمی‌نشیند. فقط میزبان‌های ChatGPT
// پذیرفته می‌شوند، پس ثبتِ آزاد راهی برای کلاینتِ دلخواه باز نمی‌کند.
import { NextResponse } from "next/server"
import { OAUTH_SCOPE, registerClient } from "@/lib/oauth"
import { authAttempts, clientIp } from "@/lib/rate-limit"

export async function POST(request: Request) {
  const ip = clientIp(request)
  if (ip !== "unknown" && authAttempts.hit(`oauth-register:${ip}`, 30, 15 * 60_000)) {
    return NextResponse.json({ error: "slow_down" }, { status: 429 })
  }
  const body = (await request.json().catch(() => null)) as { redirect_uris?: unknown; client_name?: unknown } | null
  const clientId = registerClient(body?.redirect_uris)
  if (!clientId) {
    return NextResponse.json(
      { error: "invalid_redirect_uri", error_description: "only ChatGPT https redirect URIs are accepted" },
      { status: 400 },
    )
  }
  return NextResponse.json(
    {
      client_id: clientId,
      client_name: typeof body?.client_name === "string" ? body.client_name.slice(0, 100) : "ChatGPT",
      redirect_uris: body!.redirect_uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: OAUTH_SCOPE,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  )
}
