import { z } from "zod"
import { audienceSchema } from "./campaign"
import { patientAudienceSchema } from "./campaign-patients"

export const marketingSegmentSourceSchema = z.enum(["bank", "patients"])

/** فیلتر ذخیره‌شده — بانک یا بیماران */
export const marketingSegmentFiltersSchema = z.object({
  bank: audienceSchema.optional(),
  patients: patientAudienceSchema.optional(),
})

export const createMarketingSegmentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  source: marketingSegmentSourceSchema.default("bank"),
  filters: marketingSegmentFiltersSchema,
})

export const patchMarketingSegmentSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  source: marketingSegmentSourceSchema.optional(),
  filters: marketingSegmentFiltersSchema.optional(),
})

export type MarketingSegmentFilters = z.infer<typeof marketingSegmentFiltersSchema>
