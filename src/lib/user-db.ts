// کمکی‌های مشترک مسیرهای کاربر (v1.41). دو مسیر `users` و `users/:id` هر دو
// ارائه‌دهنده را اعتبارسنجی می‌کنند و هر دو باید یک پیام `409` بدهند؛ کپیِ
// دستی همان تله‌ای بود که گاردِ دوره در `v1.39` خورد.
import { and, eq, ne, sql } from "drizzle-orm"

import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import type { SessionPayload } from "@/lib/session"

const providers = schema.providers
const users = schema.users

export async function userForChange(tx: Tx, session: SessionPayload, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${session.tid + ":users"}))`)
  const [target] = await tx.select({ id: users.id, name: users.name, role: users.role,
    active: users.active, isOwner: users.isOwner, lineId: users.lineId, providerId: users.providerId,
  }).from(users).where(eq(users.id, id)).limit(1).for("update")
  if (!target) throw new HttpError(404, "کاربر پیدا نشد")
  return target
}

export function checkDeactivation(target: { id: string; isOwner: boolean; role: string; active: boolean }, actorId: string | null, hasOtherManager: boolean) {
  if (target.id === actorId) throw new HttpError(409, "حساب خودتان را نمی‌توانید غیرفعال کنید")
  if (target.isOwner) throw new HttpError(409, "حساب مالک سیستم غیرفعال‌شدنی نیست")
  if (target.role === "management" && target.active && !hasOtherManager) throw new HttpError(409, "آخرین مدیر فعال را نمی‌توانید غیرفعال کنید")
}

export async function assertDeactivation(tx: Tx, session: SessionPayload, target: Awaited<ReturnType<typeof userForChange>>) {
  const others = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.role, "management"), eq(users.active, true), ne(users.id, target.id))).limit(1)
  checkDeactivation(target, session.uid, others.length > 0)
}

/**
 * ارائه‌دهندهٔ وصل‌شده به حسابِ واردشده (v1.43) — یا `null`.
 *
 * چرا هر بار خوانده می‌شود و در نشست نمی‌نشیند: نشست امضاشده و بی‌حالت است و
 * تا دوازده ساعت زنده می‌ماند، پس اتصالِ تازه تا خروج و ورودِ دوباره اثر
 * نمی‌کرد. یک `select` تک‌ردیفه ارزان‌تر از آن سردرگمی است.
 *
 * `null` یعنی «دامنه‌دار نکن» — نه «هیچ‌چیز نشان نده». حسابِ بی‌ارائه‌دهنده
 * باید دقیقاً همان چیزی را ببیند که پیش از این می‌دید.
 */
export async function linkedProviderId(
  tx: Tx,
  session: { uid: string | null },
): Promise<string | null> {
  if (!session.uid) return null
  const [row] = await tx
    .select({ providerId: users.providerId })
    .from(users)
    .where(eq(users.id, session.uid))
    .limit(1)
  return row?.providerId ?? null
}

/**
 * ارائه‌دهنده باید وجود داشته باشد و — اگر خودش لاین دارد — همان لاینِ حساب
 * باشد. وگرنه حسابِ لاینِ «پوست» کارش زیر نامِ ارائه‌دهندهٔ لاینِ «لیزر» در
 * تسویه می‌نشست و هیچ‌چیز در رابط این تناقض را نشان نمی‌داد.
 */
export async function assertProviderFits(tx: Tx, providerId: string, lineId: string | null) {
  const [provider] = await tx
    .select({ id: providers.id, lineId: providers.lineId, name: providers.name })
    .from(providers)
    .where(eq(providers.id, providerId))
    .limit(1)
  if (!provider) throw new HttpError(400, "ارائه‌دهنده پیدا نشد")
  if (provider.lineId && provider.lineId !== lineId)
    throw new HttpError(400, `«${provider.name}» در لاین دیگری است — لاین حساب و ارائه‌دهنده باید یکی باشد`)
}

/**
 * دو قید یکتا روی `users` هست. پیامِ ثابتِ «شماره تکراری» برای برخوردِ
 * ارائه‌دهنده دروغ می‌گفت و مالک بی‌دلیل دنبال شمارهٔ تکراری می‌گشت.
 * نامِ قید در پیام `23505` می‌آید؛ `cause` هم چک می‌شود چون `drizzle` خطا را می‌پیچد.
 */
export function uniqueMessage(error: unknown): string {
  const parts: unknown[] = [error]
  if (error && typeof error === "object") parts.push((error as { cause?: unknown }).cause)
  const text = parts
    .map((p) => (p instanceof Error ? `${p.message} ${String((p as { constraint?: string }).constraint ?? "")}` : ""))
    .join(" ")
  return text.includes("users_tenant_provider")
    ? "این ارائه‌دهنده قبلاً به حساب دیگری وصل شده است"
    : "این شماره قبلاً ثبت شده است"
}
