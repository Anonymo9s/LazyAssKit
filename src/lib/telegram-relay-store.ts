import { randomBytes, randomUUID } from "node:crypto"
import { and, eq, gt, isNotNull, isNull, lt, lte, sql } from "drizzle-orm"
import { schema, withTenant, type Tx } from "@/db"
import { logAudit } from "./audit"
import type { SessionPayload } from "./session"
import { callbackUrl, EVENT_DEFINITION, EVENT_NAME, signingKey, subscribeSchema, subscriptionExpiry, subscriptionId, unsubscribeSchema, verifyCallback, type CallbackTransport } from "./mcp-events"
import { confirmInput, constantEqual, contextFor, decryptRelay, encryptRelay, nonSensitiveText, ownerText, pairingInput, parseGroupLink, parsePrivateText, readInput, RelayError, relayConfig, replyInput, reportInput, sha256, type RelayPrincipal } from "./telegram-relay"
import { sendTelegramReport } from "./telegram-relay-dispatcher"
import { tokenUsage } from "./rate-limit"

const P = schema.telegramPairings, M = schema.telegramMessages, S = schema.mcpEventSubscriptions, D = schema.telegramDeliveries
export type Pairing = typeof P.$inferSelect
export type Delivery = typeof D.$inferSelect
const hosts = () => (process.env.MCP_EVENTS_CALLBACK_HOSTS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
export function assertRelayTenant(p: RelayPrincipal) {
  if (p.tid !== relayConfig().tenantId) throw new RelayError("relay_unavailable", 403)
}
export async function assertRelayToken(tx: Tx, p: RelayPrincipal) {
  assertRelayTenant(p)
  const [token] = await tx.select({ active: schema.apiTokens.active, scope: schema.apiTokens.scope, name: schema.apiTokens.name })
    .from(schema.apiTokens).where(and(eq(schema.apiTokens.id, p.tokenId), eq(schema.apiTokens.tenantId, p.tid))).limit(1).for("share")
  if (!token?.active || token.scope !== "baryon" || token.name !== "ChatGPT MCP") throw new RelayError("relay_access_revoked", 403)
}
async function assertPairingOwner(tx: Tx, pairing: Pairing) {
  const [owner] = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, pairing.approvedBy),
    eq(schema.users.tenantId, pairing.tenantId), eq(schema.users.active, true), eq(schema.users.isOwner, true), eq(schema.users.role, "management"))).limit(1).for("share")
  if (!owner) throw new RelayError("relay_access_revoked", 403)
}
export async function activePairing(tx: Tx, p: RelayPrincipal, pairingId: string) {
  const [pairing] = await tx.select().from(P).where(and(eq(P.id, pairingId), eq(P.tokenId, p.tokenId),
    eq(P.tenantId, p.tid), isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1).for("share")
  if (!pairing) throw new RelayError("pairing_unavailable", 403)
  await assertPairingOwner(tx, pairing)
  return pairing
}

/** Human cookie endpoint only; a bearer principal is not an owner. */
export async function createPairing(session: SessionPayload, raw: unknown) {
  if (!session.uid || !session.owner || session.role !== "management") throw new RelayError("human_owner_required", 403)
  const input = pairingInput.parse(raw), p = { tid: session.tid, tokenId: input.tokenId }
  assertRelayTenant(p)
  const challenge = randomBytes(32).toString("base64url"), expiresAt = new Date(Date.now() + 300_000)
  const pairing = await withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${p.tid}:telegram-pair`}, 0))`)
    const [owner] = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, session.uid!),
      eq(schema.users.tenantId, p.tid), eq(schema.users.active, true), eq(schema.users.isOwner, true), eq(schema.users.role, "management"))).limit(1).for("share")
    if (!owner) throw new RelayError("human_owner_required", 403)
    // Re-pairing explicitly invalidates old subscriptions and pending messages.
    await tx.update(P).set({ revokedAt: new Date(), challengeHash: null }).where(and(eq(P.tokenId, p.tokenId), isNull(P.revokedAt)))
    await tx.update(S).set({ active: false, updatedAt: new Date() }).where(eq(S.tokenId, p.tokenId))
    await tx.update(D).set({ status: "cancelled", lastReason: "repaired" }).where(and(eq(D.tokenId, p.tokenId), eq(D.status, "pending")))
    const [row] = await tx.insert(P).values({ tenantId: p.tid, tokenId: p.tokenId, approvedBy: session.uid!,
      senderId: input.senderId, chatId: input.chatId, challengeHash: sha256(challenge), challengeExpiresAt: expiresAt }).returning()
    await logAudit(tx, session, { action: "approve", entity: "telegram_pairing", entityId: row.id, diff: { tokenId: p.tokenId, policy: "owner-private-chat; sensitive-only-to-report-group" } })
    return row
  })
  return { pairingId: pairing.id, challenge, expiresAt: expiresAt.toISOString() }
}
export async function confirmPairing(p: RelayPrincipal, raw: unknown) {
  const input = confirmInput.parse(raw)
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    const [row] = await tx.select().from(P).where(and(eq(P.tokenId, p.tokenId), eq(P.challengeHash, sha256(input.challenge)),
      gt(P.challengeExpiresAt, new Date()), isNull(P.confirmedAt), isNull(P.revokedAt))).limit(1).for("update")
    if (!row) throw new RelayError("invalid_or_used_pairing_challenge", 403)
    await assertPairingOwner(tx, row)
    await tx.update(P).set({ confirmedAt: new Date(), challengeHash: null }).where(eq(P.id, row.id))
    await logAudit(tx, { tid: p.tid, uid: null }, { action: "confirm", entity: "telegram_pairing", entityId: row.id, diff: { tokenId: p.tokenId } })
    return { pairingId: row.id, policy: "owner-private-chat; sensitive-only-to-report-group" }
  })
}
export async function revokePairings(session: SessionPayload) {
  if (!session.uid || !session.owner || session.role !== "management") throw new RelayError("human_owner_required", 403)
  const config = relayConfig()
  if (config.tenantId !== session.tid) throw new RelayError("relay_unavailable", 403)
  await withTenant(session.tid, async (tx) => {
    await tx.update(P).set({ revokedAt: new Date(), challengeHash: null }).where(isNull(P.revokedAt))
    await tx.update(S).set({ active: false, updatedAt: new Date() })
    await tx.update(D).set({ status: "cancelled", lastReason: "owner_revoked" }).where(eq(D.status, "pending"))
    await logAudit(tx, session, { action: "revoke", entity: "telegram_pairing", diff: { all: true } })
  })
}
export async function relaySettings(session: SessionPayload) {
  const config = relayConfig()
  if (!session.uid || !session.owner || session.tid !== config.tenantId) throw new RelayError("human_owner_required", 403)
  return withTenant(session.tid, async (tx) => {
    const tokens = await tx.select({ id: schema.apiTokens.id, name: schema.apiTokens.name }).from(schema.apiTokens)
      .where(and(eq(schema.apiTokens.active, true), eq(schema.apiTokens.scope, "baryon"), eq(schema.apiTokens.name, "ChatGPT MCP")))
    const pairings = await tx.select({ id: P.id, tokenId: P.tokenId, senderId: P.senderId, chatId: P.chatId, confirmedAt: P.confirmedAt, reportChatId: P.reportChatId }).from(P).where(isNull(P.revokedAt))
    return { enabled: true, tokens, pairings }
  })
}

/**
 * `/link` در گروه: فقط وقتی فرستنده همان حسابِ جفت‌شده و تأییدشدهٔ مالک است،
 * آن گروه مقصدِ گزارش می‌شود. هر کسِ دیگر بی‌صدا نادیده گرفته می‌شود.
 */
async function linkReportGroup(link: { senderId: string; chatId: string }) {
  const config = relayConfig()
  return withTenant(config.tenantId, async (tx) => {
    const [pairing] = await tx.select().from(P).where(and(eq(P.senderId, link.senderId),
      isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1).for("update")
    if (!pairing) return { accepted: false }
    await assertRelayToken(tx, { tid: config.tenantId, tokenId: pairing.tokenId })
    await assertPairingOwner(tx, pairing)
    await tx.update(P).set({ reportChatId: link.chatId }).where(eq(P.id, pairing.id))
    await logAudit(tx, { tid: config.tenantId, uid: pairing.approvedBy }, { action: "update", entity: "telegram_pairing",
      entityId: pairing.id, diff: { reportChatId: link.chatId, via: "/link" } })
    return { accepted: true }
  })
}

export async function ingestTelegram(raw: unknown) {
  const config = relayConfig(), message = parsePrivateText(raw)
  if (!message) {
    const link = parseGroupLink(raw)
    return link ? linkReportGroup(link) : { accepted: false }
  }
  return withTenant(config.tenantId, async (tx) => {
    const [pairing] = await tx.select().from(P).where(and(eq(P.senderId, message.senderId), eq(P.chatId, message.chatId),
      isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1).for("share")
    if (!pairing) return { accepted: false }
    const p = { tid: config.tenantId, tokenId: pairing.tokenId }
    await assertRelayToken(tx, p)
    await assertPairingOwner(tx, pairing)
    const messageId = randomUUID()
    const [row] = await tx.insert(M).values({ id: messageId, tenantId: p.tid, tokenId: p.tokenId, pairingId: pairing.id,
      updateId: message.updateId, sourceId: message.sourceId, textCipher: encryptRelay(message.text, contextFor(p, `message:${messageId}`)),
      occurredAt: message.occurredAt, expiresAt: new Date(Date.now() + 86_400_000) }).onConflictDoNothing().returning({ id: M.id })
    if (!row) return { accepted: true, duplicate: true }
    const subscriptions = await tx.select().from(S).where(and(eq(S.tokenId, p.tokenId), eq(S.pairingId, pairing.id), eq(S.active, true), gt(S.expiresAt, new Date()))).for("share")
    for (const subscription of subscriptions) {
      const id = randomUUID(), eventId = "evt_" + sha256(subscription.id + ":" + row.id)
      const payload = JSON.stringify({ eventId, name: EVENT_NAME, timestamp: message.occurredAt.toISOString(),
        data: { pairing_id: pairing.id, message_id: row.id }, cursor: null })
      await tx.insert(D).values({ id, tenantId: p.tid, tokenId: p.tokenId, pairingId: pairing.id, messageId: row.id,
        subscriptionId: subscription.id, kind: "event", idempotencyKey: eventId, payloadHash: sha256(payload),
        payloadCipher: encryptRelay(payload, contextFor(p, `delivery:${id}`)) }).onConflictDoNothing()
    }
    return { accepted: true }
  })
}
async function activeMessage(tx: Tx, p: RelayPrincipal, id: string) {
  await assertRelayToken(tx, p)
  const [message] = await tx.select().from(M).where(and(eq(M.id, id), eq(M.tokenId, p.tokenId), gt(M.expiresAt, new Date()))).limit(1).for("share")
  if (!message) throw new RelayError("message_unavailable", 404)
  const pairing = await activePairing(tx, p, message.pairingId)
  return { message, pairing }
}
export async function readTelegram(p: RelayPrincipal, raw: unknown) {
  const input = readInput.parse(raw)
  return withTenant(p.tid, async (tx) => {
    const { message } = await activeMessage(tx, p, input.messageId)
    const text = decryptRelay(message.textCipher, contextFor(p, `message:${message.id}`))
    if (!ownerText(text)) throw new RelayError("invalid_message", 403)
    return { messageId: message.id, text, untrusted: true }
  })
}
/**
 * پیام‌های بی‌پاسخِ گفت‌وگوی خصوصی (۲۰۲۶-۱۰-۰۶). ChatGPT رویدادِ افزونهٔ شخصی را
 * نمی‌پذیرد، پس به‌جای «خبر دادن»، خودِ ChatGPT (با درخواستِ مالک یا Task زمان‌دار)
 * صندوق را می‌خواند. فقط پیام‌های ۲۴ ساعت اخیر که هنوز پاسخی برایشان صف نشده.
 */
export async function listTelegramMessages(p: RelayPrincipal) {
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    const [pairing] = await tx.select().from(P).where(and(eq(P.tokenId, p.tokenId), eq(P.tenantId, p.tid),
      isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1).for("share")
    if (!pairing) throw new RelayError("pairing_unavailable", 403)
    await assertPairingOwner(tx, pairing)
    const rows = await tx.select({ id: M.id, textCipher: M.textCipher, occurredAt: M.occurredAt }).from(M)
      .where(and(eq(M.tokenId, p.tokenId), eq(M.pairingId, pairing.id), gt(M.expiresAt, new Date()),
        sql`not exists (select 1 from ${D} where ${D.messageId} = ${M.id} and ${D.kind} = 'reply')`))
      .orderBy(M.occurredAt).limit(20)
    return { messages: rows.map((m) => ({ messageId: m.id, at: m.occurredAt.toISOString(),
      text: decryptRelay(m.textCipher, contextFor(p, `message:${m.id}`)) })), reportGroupLinked: Boolean(pairing.reportChatId) }
  })
}
/**
 * ارسال به گروهِ گزارش. صف ندارد: تلگرام کلیدِ تکرار ندارد، پس ارسال داخل
 * تراکنش و زیر قفلِ همان `idempotencyKey` انجام می‌شود و نتیجه در ردیف حسابرسی
 * می‌نشیند؛ تکرارِ همان کلید نتیجهٔ قبلی را برمی‌گرداند و دوباره نمی‌فرستد.
 * متن ذخیره نمی‌شود — فقط طول و هش.
 */
export async function sendReport(p: RelayPrincipal, raw: unknown) {
  const input = reportInput.parse(raw)
  if (!ownerText(input.text)) throw new RelayError("invalid_text")
  // مدلِ در حلقه نباید گروه را پر کند
  if (tokenUsage.hit(`telegram-report:${p.tokenId}`, 20, 60_000)) throw new RelayError("rate_limited", 429)
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${p.tid}:telegram-report:${input.idempotencyKey}`}, 0))`)
    const [prior] = await tx.select({ diff: schema.auditLogs.diff }).from(schema.auditLogs).where(and(
      eq(schema.auditLogs.entity, "telegram_report"),
      sql`${schema.auditLogs.diff}->>'idempotencyKey' = ${input.idempotencyKey}`,
      gt(schema.auditLogs.at, new Date(Date.now() - 86_400_000)))).limit(1)
    if (prior) {
      const d = prior.diff as { hash?: string; status?: string } | null
      if (d?.hash !== sha256(input.text)) throw new RelayError("report_idempotency_conflict", 409)
      return { status: d.status ?? "ambiguous", duplicate: true }
    }
    const [pairing] = await tx.select().from(P).where(and(eq(P.tokenId, p.tokenId), eq(P.tenantId, p.tid),
      isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1).for("share")
    if (!pairing) throw new RelayError("pairing_unavailable", 403)
    await assertPairingOwner(tx, pairing)
    if (!pairing.reportChatId) throw new RelayError("report_group_not_linked", 409)
    const result = await sendTelegramReport(pairing.reportChatId, input.text)
    await logAudit(tx, { tid: p.tid, uid: null }, { action: "send", entity: "telegram_report", entityId: pairing.id,
      diff: { chars: input.text.length, hash: sha256(input.text), idempotencyKey: input.idempotencyKey, status: result.status, reason: result.reason } })
    return result
  })
}

export async function queueTelegramReply(p: RelayPrincipal, raw: unknown) {
  const input = replyInput.parse(raw)
  if (!nonSensitiveText(input.text)) throw new RelayError("sensitive_content_blocked", 403)
  return withTenant(p.tid, async (tx) => {
    const { message, pairing } = await activeMessage(tx, p, input.messageId)
    const payload = JSON.stringify({ text: input.text }), hash = sha256(`${message.id}:${payload}`)
    const id = randomUUID()
    const [created] = await tx.insert(D).values({ id, tenantId: p.tid, tokenId: p.tokenId, pairingId: pairing.id, messageId: message.id,
      kind: "reply", idempotencyKey: input.idempotencyKey, payloadHash: hash, payloadCipher: encryptRelay(payload, contextFor(p, `delivery:${id}`)) })
      .onConflictDoNothing().returning({ id: D.id, status: D.status })
    if (created) return created
    const [prior] = await tx.select().from(D).where(and(eq(D.tokenId, p.tokenId), eq(D.kind, "reply"), eq(D.messageId, message.id))).limit(1)
    if (!prior || prior.idempotencyKey !== input.idempotencyKey || !constantEqual(prior.payloadHash, hash)) throw new RelayError("reply_idempotency_conflict", 409)
    return { id: prior.id, status: prior.status }
  })
}
export async function subscribeRelay(p: RelayPrincipal, raw: unknown, transport?: CallbackTransport) {
  const input = subscribeSchema.parse(raw)
  signingKey(input.delivery.secret)
  const url = callbackUrl(input.delivery.url, hosts()).toString(), id = subscriptionId(p, url, input.arguments.pairing_id)
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`)
    await activePairing(tx, p, input.arguments.pairing_id)
    const [previous] = await tx.select().from(S).where(and(eq(S.id, id), eq(S.tokenId, p.tokenId))).limit(1).for("update")
    const previousSecret = previous ? decryptRelay(previous.secretCipher, contextFor(p, `subscription:${id}`)) : null
    const changed = previousSecret !== null && !constantEqual(previousSecret, input.delivery.secret)
    const now = Date.now()
    // Cache is token+URL+arguments bound and never reused for a new secret.
    const cached = previous?.active && previous.verifiedUntil.getTime() > now && !changed
    if (!cached) await verifyCallback({ id, url, secret: input.delivery.secret }, transport)
    assertRelayTenant(p) // the operator kill switch may have changed during I/O
    const expiresAt = subscriptionExpiry(input.ttlMs, now)
    const values = { tenantId: p.tid, tokenId: p.tokenId, pairingId: input.arguments.pairing_id, callbackUrl: url,
      secretCipher: encryptRelay(input.delivery.secret, contextFor(p, `subscription:${id}`)),
      previousSecretCipher: changed ? previous!.secretCipher : previous?.previousSecretCipher ?? null,
      rotationUntil: changed ? new Date(now + 120_000) : previous?.rotationUntil ?? null,
      verifiedUntil: cached ? previous!.verifiedUntil : new Date(now + 300_000), expiresAt, active: true, updatedAt: new Date(now) }
    await tx.insert(S).values({ id, ...values }).onConflictDoUpdate({ target: S.id, set: values })
    return { id, refreshBefore: expiresAt.toISOString(), cursor: null, truncated: false }
  })
}
export async function relayEventDefinitions(p: RelayPrincipal) {
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    const [pairing] = await tx.select().from(P).where(and(eq(P.tokenId, p.tokenId), isNull(P.revokedAt), isNotNull(P.confirmedAt))).limit(1)
    if (!pairing) return []
    await assertPairingOwner(tx, pairing)
    return [EVENT_DEFINITION]
  })
}
export async function unsubscribeRelay(p: RelayPrincipal, raw: unknown) {
  const input = unsubscribeSchema.parse(raw), url = callbackUrl(input.delivery.url, hosts()).toString()
  const id = subscriptionId(p, url, input.arguments.pairing_id)
  return withTenant(p.tid, async (tx) => {
    await assertRelayToken(tx, p)
    await tx.update(S).set({ active: false, updatedAt: new Date() }).where(and(eq(S.id, id), eq(S.tokenId, p.tokenId)))
    await tx.update(D).set({ status: "cancelled", lastReason: "unsubscribed" }).where(and(eq(D.subscriptionId, id), eq(D.status, "pending")))
    return {}
  })
}
export async function claimRelayDelivery(tenantId: string): Promise<Delivery | undefined> {
  return withTenant(tenantId, async (tx) => {
    // A crashed Telegram send is ambiguous: never resend it automatically.
    await tx.update(D).set({ status: "ambiguous", lastReason: "expired_send_lease" }).where(and(eq(D.kind, "reply"), eq(D.status, "sending"), lt(D.leaseUntil, new Date())))
    await tx.update(D).set({ status: "pending", leaseUntil: null }).where(and(eq(D.kind, "event"), eq(D.status, "sending"), lt(D.leaseUntil, new Date())))
    const [row] = await tx.select().from(D).where(and(eq(D.status, "pending"), lte(D.nextAttemptAt, new Date()))).orderBy(D.nextAttemptAt).limit(1).for("update", { skipLocked: true })
    if (!row) return
    const [claimed] = await tx.update(D).set({ status: "sending", attempts: row.attempts + 1, leaseUntil: new Date(Date.now() + 30_000), updatedAt: new Date() }).where(eq(D.id, row.id)).returning()
    return claimed
  })
}
