// کمک‌کارهای سمت سرورِ استودیو — چیزهایی که هر نُه مسیر `API` لازم دارند.
//
// ⚠️ فقط سرور. `node:fs` و `@/db` وارد می‌کند.
import { AsyncLocalStorage } from "node:async_hooks"
import { withTenant, type Tx } from "@/db"
import { withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import type { SessionPayload } from "@/lib/session"
import type { UserRole } from "@/lib/session"

import { splitSlideTexts } from "./compose"
import { readTextBank, studioKeys, writeJsonAtomic } from "./storage"
import type { Format, TextSet } from "./types"

/**
 * همان `allowlist` که در `app-nav.tsx` کنار ورودی `/studio` نشسته. منوی هر نقش
 * باید دقیقاً آینهٔ همین باشد — طبق کامنت خود `app-nav.tsx`.
 */
export const STUDIO_ROLES: UserRole[] = ["management", "sales"]
const mutation = new AsyncLocalStorage<{ tid: string; tx: Tx }>()

/** Hold the same cross-process tenant lock through the whole read/change/write.
 * Reuse its transaction for audit; opening another pool connection could deadlock. */
/** استودیوی محتوا از محصول حذف شد (۲۰۲۶-۱۱-۱۴) — API فقط ۴۱۰ برمی‌گرداند. */
export function withStudioMutation<Ctx extends object = object>(
  _handler: (request: Request, ctx: Ctx & { session: SessionPayload }) => Promise<Response>,
  roles: UserRole[] = STUDIO_ROLES,
) {
  return withAuth<Ctx>(async () => {
    return Response.json(
      { error: "استودیوی محتوا حذف شده است" },
      { status: 410 },
    )
  }, roles)
}

export const FORMATS: readonly Format[] = ["post", "story", "reel-cover"]

export function isFormat(value: unknown): value is Format {
  return typeof value === "string" && (FORMATS as readonly string[]).includes(value)
}

/**
 * استودیو جدول ندارد، ولی `logAudit` تراکنش می‌خواهد. یک `withTenant` کوچک فقط
 * برای ثبت ردِ کار باز می‌شود.
 *
 * درج در جدول موجود `audit_logs` **تغییر `schema` نیست** — هیچ ستون و جدولی
 * اضافه نمی‌شود و `entity` در `audit.ts` عمداً `string` است.
 *
 * ⚠️ حسابرسی **بعد از** نوشتن فایل صدا زده می‌شود و شکستش کار را برنمی‌گرداند:
 * فایل روی دیسک نشسته و برگرداندنش کار سخت‌تری است تا یک سطر ممیزی گم‌شده.
 * برعکسش (اول ممیزی) یعنی ردِ کاری که هرگز انجام نشد.
 */
export async function audit(
  session: SessionPayload,
  entry: { action: string; entity: string; entityId?: string | null; diff?: Record<string, unknown> },
): Promise<void> {
  const current = mutation.getStore()
  if (current && current.tid !== session.tid) throw new Error("Studio tenant mismatch")
  // Preserve best-effort file-audit semantics, but no longer hide failure silently.
  const write = current
    ? current.tx.transaction((tx) => logAudit(tx, session, entry))
    : withTenant(session.tid, (tx) => logAudit(tx, session, entry))
  await write.catch(() => { console.error(JSON.stringify({ event: "studio_audit_failed" })) })
}

const MAX_TITLE = 200
const MAX_TEXT = 20_000
const MAX_CAPTION = 4_000
const MAX_HASHTAGS = 1_000
const MAX_SETS = 500

export type TextSetInput = {
  title: string
  line: string
  pillar?: string
  format: Format
  text: string
  caption?: string
  hashtags?: string
}

function trimmed(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

/**
 * بدنهٔ فرم سری متن را می‌سنجد.
 *
 * ⚠️ `reviewed` عمداً **خوانده نمی‌شود**. هرچه در بدنه بیاید نادیده گرفته
 * می‌شود؛ مقدارش را فقط `saveTextSet` تعیین می‌کند.
 */
export function parseTextSetInput(body: unknown): TextSetInput | { error: string } {
  if (!body || typeof body !== "object") return { error: "بدنهٔ درخواست نامعتبر است" }
  const raw = body as Record<string, unknown>

  const title = trimmed(raw.title, MAX_TITLE)
  if (!title) return { error: "عنوان سری لازم است" }

  const text = trimmed(raw.text, MAX_TEXT)
  if (!text) return { error: "متن سری لازم است" }
  if (splitSlideTexts(text).map((t) => t.trim()).filter(Boolean).length === 0) {
    return { error: "متن سری هیچ اسلایدی ندارد" }
  }

  const format = raw.format
  if (!isFormat(format)) return { error: "فرمت نامعتبر است" }

  return {
    title,
    line: trimmed(raw.line, 60),
    pillar: trimmed(raw.pillar, 60) || undefined,
    format,
    text,
    caption: trimmed(raw.caption, MAX_CAPTION) || undefined,
    hashtags: trimmed(raw.hashtags, MAX_HASHTAGS) || undefined,
  }
}

/**
 * سری را می‌نویسد و **`reviewed` را خودش تحمیل می‌کند**.
 *
 * ⚠️ گیت پزشکی: هر سری‌ای که از خود سایت اضافه یا ویرایش شود `reviewed: false`
 * می‌گیرد، حتی اگر قبلاً `true` بوده باشد. ویرایشِ یک سریِ تأییدشده یعنی متنش
 * دیگر همانی نیست که ناظر پزشکی دیده بود.
 */
export async function saveTextSet(
  tenantId: string,
  id: string,
  input: TextSetInput,
): Promise<TextSet | { error: string; status: number }> {
  const bank = await readTextBank(tenantId)
  const at = bank.sets.findIndex((s) => s.id === id)
  const now = new Date().toISOString()
  const slides = splitSlideTexts(input.text).map((t) => t.trim()).filter(Boolean).length

  if (at === -1 && bank.sets.length >= MAX_SETS) {
    return { error: "شمار سری‌های انبار پر شده است", status: 409 }
  }

  const set: TextSet = {
    id,
    title: input.title,
    line: input.line,
    pillar: input.pillar,
    format: input.format,
    slides,
    reviewed: false,
    text: input.text,
    caption: input.caption,
    hashtags: input.hashtags,
    createdAt: at === -1 ? now : bank.sets[at].createdAt,
    updatedAt: now,
  }

  if (at === -1) bank.sets.push(set)
  else bank.sets[at] = set

  await writeJsonAtomic(studioKeys.textBank(tenantId), bank)
  return set
}
