// RFC 9728 — سندِ کشفِ منبعِ محافظت‌شده برای کلاینتِ `MCP` (ChatGPT).
// مسیرِ پسونددار (`/.well-known/oauth-protected-resource/api/mcp`) هم همین را می‌دهد.
import { NextResponse } from "next/server"
import { OAUTH_SCOPE, publicOrigin } from "@/lib/oauth"

export function GET(request: Request) {
  const origin = publicOrigin(request)
  return NextResponse.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ["header"],
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  )
}
