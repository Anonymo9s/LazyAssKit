// صف‌کردن یک دستهٔ کمپین (v1.49 + audience Phase 1–4).
// ارسال نمی‌کند — فقط sms_outbox.
import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { z } from "zod"
import { schema, withTenant } from "@/db"
import { jsonError, withAuth } from "@/lib/api-utils"
import { logAudit } from "@/lib/audit"
import {
  audienceSchema,
  audiencesEqual,
  isAudienceReady,
  normalizeAudience,
  parseAudienceSearchParams,
  queuePhoneList,
  queueSegmentBatch,
  segmentCounts,
  type Audience,
} from "@/lib/campaign"
import {
  isPatientAudienceReady,
  normalizePatientAudience,
  patientAudienceSchema,
  patientSegmentCounts,
  queuePatientSegmentBatch,
  type PatientAudience,
} from "@/lib/campaign-patients"
import { toLatinDigits } from "@/lib/digits"
import { MARKETING_ROLES } from "@/lib/marketing"
import { smsSegments } from "@/lib/sms"

const campaigns = schema.campaigns
const MAX_QUEUE_PER_REQUEST = 100_000

const bodySchema = z.object({
  body: z.string().trim().min(1, { error: "متن پیام خالی است" }).max(700, { error: "متن بیش از حد بلند است" }),
  line: z.string().trim().min(3, { error: "خط ارسال مشخص نیست" }).max(20),
  count: z.number().int().min(1).max(MAX_QUEUE_PER_REQUEST).optional(),
  source: z.enum(["bank", "patients"]).optional(),
  audience: audienceSchema.optional(),
  patientAudience: patientAudienceSchema.optional(),
  forceAudience: z.boolean().optional(),
  phones: z.array(z.string().trim().max(30)).max(2000).optional(),
})

type LockedSnapshot = { source?: "bank" | "patients" } & Record<string, unknown>

function lockedEqualsBank(locked: unknown, next: Audience): boolean {
  if (!locked || typeof locked !== "object") return false
  const L = locked as LockedSnapshot
  if (L.source === "patients") return false
  return audiencesEqual(L as Audience, next)
}

function lockedEqualsPatients(locked: unknown, next: PatientAudience): boolean {
  if (!locked || typeof locked !== "object") return false
  const L = locked as LockedSnapshot
  if (L.source !== "patients") return false
  const rest = { ...L }
  delete rest.source
  return (
    JSON.stringify(normalizePatientAudience(rest as PatientAudience)) ===
    JSON.stringify(normalizePatientAudience(next))
  )
}

export const POST = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")

    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "ورودی نامعتبر است")
    const input = parsed.data

    const hasList = (input.phones?.length ?? 0) > 0
    const source = input.source ?? (input.patientAudience ? "patients" : "bank")
    const hasBank = source === "bank" && input.audience !== undefined
    const hasPatients = source === "patients" && input.patientAudience !== undefined
    const hasSegment = hasBank || hasPatients

    if (hasList === hasSegment) {
      return jsonError(400, "یا فهرست شماره بده یا بخشی از مخاطبان، نه هر دو")
    }
    if (hasBank && input.audience && !isAudienceReady(input.audience)) {
      return jsonError(400, "منطقه را انتخاب کنید یا «همه‌ی مناطق» را بزنید")
    }
    if (hasPatients && input.patientAudience && !isPatientAudienceReady(input.patientAudience)) {
      return jsonError(400, "حداقل یک صافی بیمار مشخص کنید")
    }

    const line = toLatinDigits(input.line)

    const result = await withTenant(session.tid, async (tx) => {
      const [campaign] = await tx
        .select({
          id: campaigns.id,
          name: campaigns.name,
          channel: campaigns.channel,
          audience: campaigns.audience,
        })
        .from(campaigns)
        .where(eq(campaigns.id, id))
        .limit(1)
      if (!campaign) return { error: "کمپین پیدا نشد" as const }
      if (campaign.channel !== "sms") return { error: "این کمپین کانال پیامکی ندارد" as const }

      if (hasList) {
        const queued = await queuePhoneList(tx, {
          campaignId: id,
          phones: input.phones ?? [],
          body: input.body,
          line,
          createdBy: session.uid ?? null,
        })
        await logAudit(tx, session, {
          action: "queue",
          entity: "campaign_sms",
          entityId: id,
          diff: { line, queued: queued.queued, segments: smsSegments(input.body), source: "list" },
        })
        return { ...queued, remaining: 0, error: null }
      }

      if (hasBank && input.audience) {
        const segmentAudience = normalizeAudience(input.audience)
        if (
          campaign.audience &&
          !lockedEqualsBank(campaign.audience, segmentAudience) &&
          !input.forceAudience
        ) {
          return {
            error:
              "صافی این کمپین قفل است؛ برای ادامه همان صافی را بفرستید یا forceAudience بزنید" as const,
          }
        }
        const { remaining } = await segmentCounts(tx, id, segmentAudience)
        const want = Math.min(input.count ?? remaining, remaining, MAX_QUEUE_PER_REQUEST)
        if (want < 1) return { error: "مخاطبی برای صف نمانده" as const }
        if (input.count !== undefined && input.count > remaining) {
          return { error: "تعداد از باقی‌ماندهٔ بخش بیشتر است" as const }
        }
        const queued = await queueSegmentBatch(tx, {
          campaignId: id,
          audience: segmentAudience,
          body: input.body,
          line,
          count: want,
          createdBy: session.uid ?? null,
        })
        await tx
          .update(campaigns)
          .set({ audience: { source: "bank", ...segmentAudience }, updatedAt: new Date() })
          .where(eq(campaigns.id, id))
        await logAudit(tx, session, {
          action: "queue",
          entity: "campaign_sms",
          entityId: id,
          diff: { line, queued: queued.queued, segments: smsSegments(input.body), source: "bank" },
        })
        return { ...queued, duplicates: 0, invalid: 0, error: null }
      }

      if (hasPatients && input.patientAudience) {
        const patientAudience = normalizePatientAudience(input.patientAudience)
        if (
          campaign.audience &&
          !lockedEqualsPatients(campaign.audience, patientAudience) &&
          !input.forceAudience
        ) {
          return {
            error:
              "صافی این کمپین قفل است؛ برای ادامه همان صافی را بفرستید یا forceAudience بزنید" as const,
          }
        }
        const { remaining } = await patientSegmentCounts(tx, id, patientAudience)
        const want = Math.min(input.count ?? remaining, remaining, MAX_QUEUE_PER_REQUEST)
        if (want < 1) return { error: "مخاطبی برای صف نمانده" as const }
        if (input.count !== undefined && input.count > remaining) {
          return { error: "تعداد از باقی‌ماندهٔ بخش بیشتر است" as const }
        }
        const queued = await queuePatientSegmentBatch(tx, {
          campaignId: id,
          audience: patientAudience,
          body: input.body,
          line,
          count: want,
          createdBy: session.uid ?? null,
        })
        await tx
          .update(campaigns)
          .set({ audience: { source: "patients", ...patientAudience }, updatedAt: new Date() })
          .where(eq(campaigns.id, id))
        await logAudit(tx, session, {
          action: "queue",
          entity: "campaign_sms",
          entityId: id,
          diff: {
            line,
            queued: queued.queued,
            segments: smsSegments(input.body),
            source: "patients",
          },
        })
        return { ...queued, duplicates: 0, invalid: 0, error: null }
      }

      return { error: "ورودی نامعتبر است" as const }
    })

    if (result.error) return jsonError(result.error === "کمپین پیدا نشد" ? 404 : 400, result.error)

    const segments = smsSegments(input.body)
    return NextResponse.json({
      queued: result.queued,
      duplicates: result.duplicates ?? 0,
      invalid: result.invalid ?? 0,
      remaining: result.remaining,
      segments,
      parts: segments * result.queued,
    })
  },
  [...MARKETING_ROLES],
)

export const GET = withAuth<{ params: Promise<{ id: string }> }>(
  async (request, { params, session }) => {
    const { id } = await params
    if (!z.uuid().safeParse(id).success) return jsonError(400, "شناسه نامعتبر است")
    const url = new URL(request.url)
    const audience = parseAudienceSearchParams(url.searchParams)
    if (!audience) return jsonError(400, "منطقه را انتخاب کنید یا «همه‌ی مناطق» را بزنید")

    const counts = await withTenant(session.tid, (tx) => segmentCounts(tx, id, audience))
    return NextResponse.json(counts, {
      headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
    })
  },
  [...MARKETING_ROLES],
)
