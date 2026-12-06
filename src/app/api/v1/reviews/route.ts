// فهرست نظرات داخل اپ: ثبت‌شده‌ها و لینک‌هایی که هنوز پیامک نشده‌اند.
import { desc, eq, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { parsePaging, withAuth } from "@/lib/api-utils"
import { surveyPublicUrl } from "@/lib/visit-review"

const reviews = schema.visitReviews
const patients = schema.patients

export const GET = withAuth(async (request, { session }) => {
  const { pageSize, offset } = parsePaging(new URL(request.url).searchParams)

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: reviews.id,
        rating: reviews.rating,
        comment: reviews.comment,
        submittedAt: reviews.submittedAt,
        token: reviews.token,
        patientName: patients.name,
        patientId: patients.id,
        appointmentId: reviews.appointmentId,
      })
      .from(reviews)
      .innerJoin(patients, eq(patients.id, reviews.patientId))
      .orderBy(sql`${reviews.submittedAt} is null desc`, desc(reviews.createdAt))
      .limit(pageSize)
      .offset(offset),
  )

  // لینک کامل نظرسنجی فقط برای مدیریت/پذیرش؛ فروش فهرست و متن نظر را می‌بیند
  // ولی URL عمومی را نه (ممیزی کلینیک T3).
  const maySeeSurveyUrl = session.role === "management" || session.role === "secretary"

  return NextResponse.json({
    rows: rows.map(({ token, submittedAt, ...row }) => ({
      ...row,
      submittedAt,
      surveyUrl: submittedAt || !maySeeSurveyUrl ? null : surveyPublicUrl(token),
    })),
  })
}, ["management", "secretary", "sales"])
