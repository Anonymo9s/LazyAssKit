import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { isUniqueViolation } from "@/lib/patient-code"
import { providerCreateSchema } from "@/lib/schemas"

const providers = schema.providers

/** فهرست ارائه‌دهنده‌ها برای فرم ثبت خدمت — همه نقش‌ها می‌خوانند */
export const GET = withAuth(async (_request, { session }) => {
  const rows = await withTenant(session.tid, (tx) =>
    tx.select().from(providers).orderBy(providers.name, providers.id),
  )
  return NextResponse.json(rows)
})

export const POST = withAuth(async (request, { session }) => {
  const parsed = providerCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  }
  const body = parsed.data

  try {
    const row = await withTenant(session.tid, async (tx) => {
      // FK از RLS عبور می‌کند — لاین (اگر داده شده) داخل تنانت چک می‌شود
      if (body.lineId) {
        const [line] = await tx
          .select({ id: schema.serviceLines.id })
          .from(schema.serviceLines)
          .where(eq(schema.serviceLines.id, body.lineId))
          .limit(1)
        if (!line) throw new HttpError(400, "لاین پیدا نشد")
      }

      const [inserted] = await tx
        .insert(providers)
        .values({ ...body, lineId: body.lineId ?? null, tenantId: session.tid })
        .returning()
      await logAudit(tx, session, {
        action: "create",
        entity: "provider",
        entityId: inserted.id,
        diff: body,
      })
      return inserted
    })
    return NextResponse.json(row, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    // `providers_tenant_code` — حرف کد در هر تنانت یکتاست
    if (isUniqueViolation(error)) return jsonError(409, "این حرف کد قبلاً به ارائه‌دهندهٔ دیگری داده شده است")
    throw error
  }
}, ["management"])
