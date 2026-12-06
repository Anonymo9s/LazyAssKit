import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { z } from "zod"
import { verify } from "@node-rs/argon2"
import { eq } from "drizzle-orm"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { boundedJson, pairingInput, RelayError, relayEnabled } from "@/lib/telegram-relay"
import { createPairing, relaySettings, revokePairings } from "@/lib/telegram-relay-store"
import { publicOrigin } from "@/lib/oauth"
import { authAttempts } from "@/lib/rate-limit"

const failure = (e: unknown) => e instanceof RelayError ? jsonError(e.status, e.reason)
  : e instanceof ZodError ? jsonError(400, "invalid_pairing") : jsonError(503, "relay_unavailable")
// Cookie + current human owner only. Explicit origin/fetch checks add CSRF
// protection beyond SameSite cookies. Baryon tokens are denied by withAuth.
function sameOrigin(request: Request) {
  const origin = request.headers.get("origin")
  const expected = publicOrigin(request)
  return origin === expected && request.headers.get("sec-fetch-site") !== "cross-site"
}
export const GET = withAuth(async (_request, { session }) => {
  if (!relayEnabled()) return NextResponse.json({ enabled: false, tokens: [], pairings: [] })
  try { return NextResponse.json(await relaySettings(session)) } catch (e) { return failure(e) }
}, ["management"], true)
const approveInput = pairingInput.extend({ password: z.string().min(1).max(200) }).strict()
export const POST = withAuth(async (request, { session }) => {
  if (!sameOrigin(request)) return jsonError(403, "same_origin_required")
  try {
    if (!relayEnabled()) throw new RelayError("relay_disabled", 503)
    if (!session.uid) throw new RelayError("human_owner_required", 403)
    const { password, ...input } = approveInput.parse(await boundedJson(request))
    if (authAttempts.hit(`telegram-pair-approve:${session.uid}`, 5, 15 * 60_000)) return jsonError(429, "تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید")
    const [owner] = await withTenant(session.tid, (tx) => tx.select({ passwordHash: schema.users.passwordHash })
      .from(schema.users).where(eq(schema.users.id, session.uid!)).limit(1))
    if (!owner || !(await verify(owner.passwordHash, password))) throw new RelayError("owner_password_invalid", 403)
    return NextResponse.json(await createPairing(session, input), { status: 201 })
  }
  catch (e) { return failure(e) }
}, ["management"], true)
export const DELETE = withAuth(async (request, { session }) => {
  if (!sameOrigin(request)) return jsonError(403, "same_origin_required")
  try { await revokePairings(session); return NextResponse.json({ revoked: true }) } catch (e) { return failure(e) }
}, ["management"], true)
