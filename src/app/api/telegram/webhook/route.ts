import { NextResponse } from "next/server"
import { tokenUsage } from "@/lib/rate-limit"
import { boundedJson, constantEqual, RelayError, relayConfig } from "@/lib/telegram-relay"
import { ingestTelegram } from "@/lib/telegram-relay-store"

export const runtime = "nodejs"
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store, private" }
  try {
    const config = relayConfig()
    const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? ""
    if (supplied.length > 256 || !constantEqual(supplied, config.webhookSecret)) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers })
    if (tokenUsage.hit(`telegram-webhook:${config.tenantId}`, 60, 60_000)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers })
    // Persist and enqueue atomically; never call clinical APIs, an LLM, or
    // Telegram/OpenAI network delivery from the Telegram webhook request.
    await ingestTelegram(await boundedJson(request))
    return NextResponse.json({ ok: true }, { headers })
  } catch (e) {
    if (e instanceof RelayError) return NextResponse.json({ error: e.reason }, { status: e.status, headers })
    console.warn(JSON.stringify({ event: "telegram_webhook_failed" }))
    return NextResponse.json({ error: "temporarily_unavailable" }, { status: 503, headers })
  }
}
