// ابطال/فعال‌سازی توکن API — تصمیم مالک (2026-08-08): انقضای زمانی ندارد، فقط `active`.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { apiTokenPatchSchema } from "@/lib/schemas"

const tokens = schema.apiTokens

export const PATCH = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const parsed = apiTokenPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const { active } = parsed.data

    try {
      const row = await withTenant(session.tid, async (tx) => {
        const [updated] = await tx
          .update(tokens)
          .set({ active, updatedAt: new Date() })
          .where(eq(tokens.id, id))
          .returning({
            id: tokens.id,
            name: tokens.name,
            scope: tokens.scope,
            active: tokens.active,
            createdAt: tokens.createdAt,
          })
        if (!updated) throw new HttpError(404, "توکن پیدا نشد")
        await logAudit(tx, session, {
          action: active ? "activate" : "revoke",
          entity: "api_token",
          entityId: id,
          diff: { active },
        })
        return updated
      })
      return NextResponse.json(row)
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.status, error.message)
      throw error
    }
  },
  ["management"],
  true,
)
