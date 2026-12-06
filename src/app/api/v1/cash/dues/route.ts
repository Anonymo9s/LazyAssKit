// فهرست سررسید چک و نسیه. وصول را به نقد تبدیل نمی‌کند.
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm"
import { NextResponse } from "next/server"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { addDays } from "@/lib/cash-day"
import { tehranIsoDate } from "@/lib/date"

const payments = schema.payments
const appts = schema.appointments
const patients = schema.patients

export const GET = withAuth(async (request, { session }) => {
  const bucket = new URL(request.url).searchParams.get("bucket") ?? "week"
  if (bucket !== "overdue" && bucket !== "week" && bucket !== "later")
    return jsonError(400, "بازهٔ سررسید نامعتبر است")

  const today = tehranIsoDate(new Date())
  const weekEnd = addDays(today, 7)
  const due =
    bucket === "overdue"
      ? lt(payments.dueDate, today)
      : bucket === "week"
        ? and(gte(payments.dueDate, today), lt(payments.dueDate, weekEnd))
        : gte(payments.dueDate, weekEnd)

  const rows = await withTenant(session.tid, (tx) =>
    tx
      .select({
        id: payments.id,
        dueDate: payments.dueDate,
        method: payments.method,
        reference: payments.reference,
        amount: payments.amount,
        patientName: patients.name,
      })
      .from(payments)
      .innerJoin(appts, eq(appts.id, payments.appointmentId))
      .innerJoin(patients, eq(patients.id, appts.patientId))
      .where(and(eq(payments.kind, "payment"), inArray(payments.method, ["cheque", "credit"]), due))
      .orderBy(asc(payments.dueDate))
      .limit(300),
  )

  return NextResponse.json({ today, bucket, rows })
}, ["management", "secretary"])
