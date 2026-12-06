// مدیریت توکن‌های API بیرونی — فقط نقش `management`.
import { asc } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { generateApiToken, hashApiToken } from "@/lib/api-token"
import { HttpError, jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import { apiTokenCreateSchema } from "@/lib/schemas"

const tokens = schema.apiTokens

/** هش هرگز برنگردد — نه به UI، نه به `audit` */
const listColumns = {
  id: tokens.id,
  name: tokens.name,
  scope: tokens.scope,
  active: tokens.active,
  createdAt: tokens.createdAt,
}

export const GET = withAuth(async (request, { session }) => {
  const rows = await withTenant(session.tid, (tx) =>
    tx.select(listColumns).from(tokens).orderBy(asc(tokens.createdAt), tokens.id),
  )
  return NextResponse.json(rows)
// فقط مالک سیستم — «مدیر» عادی توکن API نمی‌سازد (تصمیم مالک ۲۰۲۶-۰۸-۰۹)
}, ["management"], true)

/** مقدار خام توکن فقط در همین پاسخ می‌آید و دیگر بازیابی‌شدنی نیست */
export const POST = withAuth(async (request, { session }) => {
  const parsed = apiTokenCreateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
  const body = parsed.data
  const raw = generateApiToken()

  try {
    const row = await withTenant(session.tid, async (tx) => {
      const [inserted] = await tx
        .insert(tokens)
        .values({
          tenantId: session.tid,
          name: body.name,
          tokenHash: hashApiToken(raw),
          scope: body.scope,
        })
        .returning(listColumns)
      // فقط نام و دامنه در حسابرسی — نه توکن، نه هشش
      await logAudit(tx, session, {
        action: "create",
        entity: "api_token",
        entityId: inserted.id,
        diff: { name: body.name, scope: body.scope },
      })
      return inserted
    })
    return NextResponse.json({ ...row, token: raw }, { status: 201 })
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    throw error
  }
// فقط مالک سیستم — «مدیر» عادی توکن API نمی‌سازد (تصمیم مالک ۲۰۲۶-۰۸-۰۹)
}, ["management"], true)
