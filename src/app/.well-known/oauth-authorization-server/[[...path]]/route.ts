// RFC 8414 — فرادادهٔ سرورِ مجوز. فقط `authorization_code` با `PKCE S256` و
// کلاینتِ عمومی (بدون راز)؛ ثبتِ پویا فقط `redirect_uri`ِ ChatGPT را می‌پذیرد.
import { NextResponse } from "next/server"
import { OAUTH_SCOPE, publicOrigin } from "@/lib/oauth"

export function GET(request: Request) {
  const origin = publicOrigin(request)
  return NextResponse.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [OAUTH_SCOPE],
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  )
}
