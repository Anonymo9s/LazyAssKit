import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { diffOf, logAudit } from "@/lib/audit"
import { isUniqueViolation } from "@/lib/patient-code"
import { providerPatchSchema } from "@/lib/schemas"

const providers = schema.providers

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const parsed = providerPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    }

    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [current] = await tx.select().from(providers).where(eq(providers.id, id)).limit(1)
        if (!current) throw new HttpError(404, "ارائه‌دهنده پیدا نشد")

        // FK از RLS عبور می‌کند — لاین جدید داخل تنانت چک می‌شود
        if (parsed.data.lineId) {
          const [line] = await tx
            .select({ id: schema.serviceLines.id })
            .from(schema.serviceLines)
            .where(eq(schema.serviceLines.id, parsed.data.lineId))
            .limit(1)
          if (!line) throw new HttpError(400, "لاین پیدا نشد")
        }

        const [updated] = await tx
          .update(providers)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(providers.id, id))
          .returning()
        await logAudit(tx, session, {
          action: "update",
          entity: "provider",
          entityId: id,
          diff: diffOf(current, parsed.data),
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      // `providers_tenant_code` — حرف کد در هر تنانت یکتاست
      if (isUniqueViolation(error)) return jsonError(409, "این حرف کد قبلاً به ارائه‌دهندهٔ دیگری داده شده است")
      throw error
    }
  },
  ["management"],
)
