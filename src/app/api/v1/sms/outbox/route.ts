// فهرست صف پیامک (v1.31) — `?status=queued|sent|failed`، پیش‌فرض «در انتظار».
import { and, desc, eq, isNull, ne } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"

const outbox = schema.smsOutbox

const statusParam = z.enum(["queued", "sent", "failed", "sending"]).default("queued")

export const GET = withAuth(async (request, { session }) => {
  const parsed = statusParam.safeParse(
    new URL(request.url).searchParams.get("status") ?? undefined,
  )
  if (!parsed.success) return jsonError(400, "وضعیت نامعتبر است")
  const status = parsed.data

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: outbox.id,
        kind: outbox.kind,
        toPhone: outbox.toPhone,
        body: outbox.body,
        status: outbox.status,
        error: outbox.error,
        sentAt: outbox.sentAt,
        createdAt: outbox.createdAt,
      })
      .from(outbox)
      // ردیف‌های کمپین عمداً بیرون‌اند (v1.49): یک ارسالِ هزارتایی، صفِ منشی
      // را دفن می‌کرد و یادآوری‌های واقعی گم می‌شدند. کنسول کمپین نمای
      // تجمیعیِ خودش را از `sms-stats` می‌گیرد.
      .where(
        and(
          eq(outbox.status, status),
          ne(outbox.kind, "campaign"),
          isNull(outbox.campaignId),
        ),
      )
      // «در انتظار» قدیمی‌ترها اول (ترتیب ارسال)؛ بایگانی تازه‌ترها اول
      .orderBy(status === "queued" ? outbox.createdAt : desc(outbox.createdAt))
      .limit(100),
  )
  return NextResponse.json(rows, {
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  })
}, ["management", "secretary"])
