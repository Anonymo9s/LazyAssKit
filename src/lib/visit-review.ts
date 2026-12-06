// نظرسنجی پایان‌جلسه: ساخت توکن، صف پیامک، نوتیف اختیاری تلگرام.
import { randomBytes } from "node:crypto"
import { and, eq, isNull } from "drizzle-orm"
import { adminDb, schema } from "@/db"
import type { withTenant } from "@/db"
import { serviceLineOf, smsBrandName } from "@/lib/sms"
import { isAutoSmsEnabled } from "@/lib/sms-auto"
import { smsOutboxValues } from "@/lib/sms-kinds"
import { renderSmsTemplate, smsTemplatesOf } from "@/lib/sms-templates"
import { sendTelegramReport } from "@/lib/telegram-relay-dispatcher"

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0]
type Session = { tid: string; uid: string | null }

const reviews = schema.visitReviews
const tenants = schema.tenants
const outbox = schema.smsOutbox
const pairings = schema.telegramPairings

export function newSurveyToken(): string {
  return randomBytes(24).toString("base64url")
}

export function surveyPublicUrl(token: string): string {
  const base = process.env.PUBLIC_APP_URL?.replace(/\/$/, "") || "https://clinic.example.com"
  return `${base}/survey/${token}`
}

/** بعد از گذار نوبت به done — یک‌بار، ایدمپوتنت با یکتایی appointment */
export async function queueVisitSurvey(
  tx: Tx,
  session: Session,
  input: {
    appointmentId: string
    patientId: string
    patientName: string
    patientPhone: string | null
  },
): Promise<{ token: string; queued: boolean } | null> {
  const [existing] = await tx
    .select({ id: reviews.id, token: reviews.token })
    .from(reviews)
    .where(eq(reviews.appointmentId, input.appointmentId))
    .limit(1)
  if (existing) return { token: existing.token, queued: false }

  const token = newSurveyToken()
  await tx.insert(reviews).values({
    tenantId: session.tid,
    appointmentId: input.appointmentId,
    patientId: input.patientId,
    token,
  })

  if (!input.patientPhone) return { token, queued: false }

  const [tenant] = await tx.select({ name: tenants.name, config: tenants.config }).from(tenants).limit(1)
  // پیش‌فرض خاموش — بدون روشن‌کردن در تنظیمات، فقط توکن نظرسنجی ساخته می‌شود
  if (!isAutoSmsEnabled(tenant?.config, "survey")) return { token, queued: false }

  const templates = smsTemplatesOf(tenant?.config)
  const link = surveyPublicUrl(token)
  const body = renderSmsTemplate(templates.survey_thanks, {
    name: input.patientName,
    clinic: smsBrandName(tenant?.name),
    link,
  })
  const line = serviceLineOf(tenant?.config)

  await tx.insert(outbox).values(
    smsOutboxValues({
      tenantId: session.tid,
      kind: "survey",
      toPhone: input.patientPhone,
      body,
      lineNumber: line,
      appointmentId: input.appointmentId,
      createdBy: session.uid,
    }),
  )

  return { token, queued: true }
}

/** بهترین تلاش — اگر رله/گروه گزارش نباشد، سکوت */
export async function notifyReviewTelegram(input: {
  tenantId: string
  rating: number
  comment: string | null
  patientName: string
}): Promise<void> {
  try {
    const [pairing] = await adminDb
      .select({ reportChatId: pairings.reportChatId })
      .from(pairings)
      .where(and(eq(pairings.tenantId, input.tenantId), isNull(pairings.revokedAt)))
      .limit(1)
    if (!pairing?.reportChatId) return
    const stars = "★".repeat(input.rating) + "☆".repeat(5 - input.rating)
    const text =
      `نظر جدید ${stars}\n` +
      `بیمار: ${input.patientName}\n` +
      (input.comment ? `متن: ${input.comment}` : "بدون توضیح")
    await sendTelegramReport(pairing.reportChatId, text)
  } catch {
    // رله خاموش یا خطا — نظرسنجی نباید بشکند
  }
}
