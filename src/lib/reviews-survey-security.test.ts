import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionPayload } from "./session"

const TID = "11111111-1111-4111-8111-111111111111"
const UID = "22222222-2222-4222-8222-222222222222"
const SURVEY_TOKEN = "survey-token-abcdefghijklmnop"

const state = vi.hoisted(() => ({
  session: null as SessionPayload | null,
  reviewRows: [] as Array<{
    id: string
    rating: number | null
    comment: string | null
    submittedAt: string | null
    token: string
    patientName: string
    patientId: string
    appointmentId: string | null
  }>,
  surveyRow: null as {
    id: string
    tenantId: string
    submittedAt: Date | null
    patientId: string
    rating: number | null
    clinicName: string
  } | null,
  hits: [] as string[],
}))

vi.mock("@/lib/api-utils", async (original) => {
  const actual = await original<typeof import("@/lib/api-utils")>()
  return {
    ...actual,
    withAuth:
      (handler: (req: Request, ctx: { session: SessionPayload }) => Promise<Response>) =>
      async (req: Request) => {
        if (!state.session) return actual.jsonError(401, "وارد نشده‌اید")
        return handler(req, { session: state.session })
      },
  }
})

vi.mock("@/db", () => ({
  schema: {
    visitReviews: {
      id: "id",
      rating: "rating",
      comment: "comment",
      submittedAt: "submitted_at",
      token: "token",
      patientId: "patient_id",
      appointmentId: "appointment_id",
      tenantId: "tenant_id",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
    patients: { id: "id", name: "name" },
    tenants: { id: "id", name: "name" },
  },
  withTenant: async (_tid: string, fn: (tx: unknown) => unknown) =>
    fn({
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            orderBy: () => ({
              limit: () => ({
                offset: async () => state.reviewRows,
              }),
            }),
          }),
          where: () => ({
            limit: async () =>
              state.surveyRow
                ? [{ name: "بیمار" }]
                : [],
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () =>
              state.surveyRow
                ? [{ rating: 5, comment: null }]
                : [],
          }),
        }),
      }),
    }),
  adminDb: {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            limit: async () =>
              state.surveyRow
                ? [
                    {
                      id: state.surveyRow.id,
                      submittedAt: state.surveyRow.submittedAt,
                      rating: state.surveyRow.rating,
                      clinicName: state.surveyRow.clinicName,
                    },
                  ]
                : [],
          }),
        }),
        where: () => ({
          limit: async () =>
            state.surveyRow
              ? [
                  {
                    id: state.surveyRow.id,
                    tenantId: state.surveyRow.tenantId,
                    submittedAt: state.surveyRow.submittedAt,
                    patientId: state.surveyRow.patientId,
                  },
                ]
              : [],
        }),
      }),
    }),
  },
}))

vi.mock("@/lib/rate-limit", () => ({
  clientIp: () => "203.0.113.9",
  authAttempts: {
    hit: (key: string, max: number) => {
      state.hits.push(key)
      const count = state.hits.filter((h) => h === key).length
      return count > max
    },
  },
}))

vi.mock("@/lib/visit-review", () => ({
  surveyPublicUrl: (token: string) => `https://example.test/survey/${token}`,
  notifyReviewTelegram: async () => undefined,
}))

import { GET as getReviews } from "@/app/api/v1/reviews/route"
import { GET as getSurvey, POST as postSurvey } from "@/app/api/v1/survey/[token]/route"

beforeEach(() => {
  state.session = {
    uid: UID,
    tid: TID,
    role: "sales",
    lineId: null,
    owner: false,
    exp: 9999999999,
  }
  state.reviewRows = [
    {
      id: "r1",
      rating: null,
      comment: null,
      submittedAt: null,
      token: SURVEY_TOKEN,
      patientName: "آزما",
      patientId: "p1",
      appointmentId: null,
    },
  ]
  state.surveyRow = {
    id: "r1",
    tenantId: TID,
    submittedAt: null,
    patientId: "p1",
    rating: null,
    clinicName: "کلینیک آزمایشی",
  }
  state.hits = []
})

describe("GET /reviews surveyUrl visibility", () => {
  it("hides surveyUrl from sales and shows it to management/secretary", async () => {
    state.session = { ...state.session!, role: "sales" }
    const sales = await (await getReviews(new Request("http://localhost/api/v1/reviews"), {})).json()
    expect(sales.rows[0].surveyUrl).toBeNull()

    state.session = { ...state.session!, role: "secretary" }
    const secretary = await (await getReviews(new Request("http://localhost/api/v1/reviews"), {})).json()
    expect(secretary.rows[0].surveyUrl).toBe(`https://example.test/survey/${SURVEY_TOKEN}`)

    state.session = { ...state.session!, role: "management" }
    const management = await (await getReviews(new Request("http://localhost/api/v1/reviews"), {})).json()
    expect(management.rows[0].surveyUrl).toBe(`https://example.test/survey/${SURVEY_TOKEN}`)
  })
})

describe("public survey rate limits", () => {
  const params = Promise.resolve({ token: SURVEY_TOKEN })

  it("rate-limits POST submit by token after the configured ceiling", async () => {
    const req = () =>
      postSurvey(
        new Request("http://localhost/api/v1/survey/" + SURVEY_TOKEN, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ rating: 5 }),
        }),
        { params },
      )

    for (let i = 0; i < 10; i++) {
      const res = await req()
      expect(res.status).not.toBe(429)
    }
    expect((await req()).status).toBe(429)
    expect(state.hits.some((h) => h.startsWith("survey-submit:token:"))).toBe(true)
    expect(state.hits.some((h) => h.startsWith("survey-submit:ip:"))).toBe(true)
  })

  it("rate-limits GET lookup by token", async () => {
    const req = () =>
      getSurvey(
        new Request("http://localhost/api/v1/survey/" + SURVEY_TOKEN, {
          headers: { "x-forwarded-for": "203.0.113.9" },
        }),
        { params },
      )
    for (let i = 0; i < 60; i++) {
      expect((await req()).status).not.toBe(429)
    }
    expect((await req()).status).toBe(429)
  })
})
