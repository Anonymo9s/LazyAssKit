// ثبت عمومی نظرسنجی با توکن — بدون نشست مرورگر.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { adminDb, schema, withTenant } from "@/db"
import { jsonError } from "@/lib/api-utils"
import { authAttempts, clientIp } from "@/lib/rate-limit"
import { notifyReviewTelegram } from "@/lib/visit-review"

const reviews = schema.visitReviews
const patients = schema.patients

const submitSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  })
  .strict()

const LOOKUP_PER_TOKEN = 60
const LOOKUP_PER_IP = 120
const SUBMIT_PER_TOKEN = 10
const SUBMIT_PER_IP = 30
const WINDOW_MS = 15 * 60_000

function surveyRateLimited(
  request: Request,
  token: string,
  kind: "lookup" | "submit",
): boolean {
  const ip = clientIp(request)
  const tokenMax = kind === "lookup" ? LOOKUP_PER_TOKEN : SUBMIT_PER_TOKEN
  const ipMax = kind === "lookup" ? LOOKUP_PER_IP : SUBMIT_PER_IP
  if (authAttempts.hit(`survey-${kind}:token:${token}`, tokenMax, WINDOW_MS)) return true
  if (ip !== "unknown" && authAttempts.hit(`survey-${kind}:ip:${ip}`, ipMax, WINDOW_MS)) return true
  return false
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params
  if (!token || token.length < 16 || token.length > 80) return jsonError(400, "لینک نامعتبر است")
  if (surveyRateLimited(request, token, "lookup")) {
    return jsonError(429, "تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید")
  }

  const [row] = await adminDb
    .select({
      id: reviews.id,
      submittedAt: reviews.submittedAt,
      rating: reviews.rating,
      clinicName: schema.tenants.name,
    })
    .from(reviews)
    .innerJoin(schema.tenants, eq(schema.tenants.id, reviews.tenantId))
    .where(eq(reviews.token, token))
    .limit(1)

  if (!row) return jsonError(404, "لینک پیدا نشد")
  return NextResponse.json({
    clinicName: row.clinicName,
    submitted: row.submittedAt !== null,
    rating: row.rating,
  })
}

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params
  if (!token || token.length < 16 || token.length > 80) return jsonError(400, "لینک نامعتبر است")
  if (surveyRateLimited(request, token, "submit")) {
    return jsonError(429, "تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید")
  }
  const parsed = submitSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")

  const [found] = await adminDb
    .select({
      id: reviews.id,
      tenantId: reviews.tenantId,
      submittedAt: reviews.submittedAt,
      patientId: reviews.patientId,
    })
    .from(reviews)
    .where(eq(reviews.token, token))
    .limit(1)
  if (!found) return jsonError(404, "لینک پیدا نشد")
  if (found.submittedAt) return jsonError(409, "این نظر قبلاً ثبت شده")

  const saved = await withTenant(found.tenantId, async (tx) => {
    const now = new Date()
    const [updated] = await tx
      .update(reviews)
      .set({
        rating: parsed.data.rating,
        comment: parsed.data.comment?.trim() || null,
        submittedAt: now,
        updatedAt: now,
      })
      .where(eq(reviews.id, found.id))
      .returning({
        rating: reviews.rating,
        comment: reviews.comment,
      })
    const [patient] = await tx
      .select({ name: patients.name })
      .from(patients)
      .where(eq(patients.id, found.patientId))
      .limit(1)
    return { updated, patientName: patient?.name ?? "بیمار" }
  })

  if (saved.updated?.rating) {
    void notifyReviewTelegram({
      tenantId: found.tenantId,
      rating: saved.updated.rating,
      comment: saved.updated.comment,
      patientName: saved.patientName,
    })
  }

  return NextResponse.json({ ok: true })
}
