-- LAZ-67 / LAZ-71: discount expand + constraint realign (after 0075 enum ADD VALUE).
-- Closed settlements money columns are NOT rewritten.
--
-- Named provider cutover (end old → insert rent/sales_pct/profit_pct with identical
-- Owner numbers) is **not** done here — see:
--   npm run db:prepare-contract-cutover
-- In-place rule_type renames were removed so open rows keep legacy enums until the
-- prep script ends them and starts new rows (engine still accepts legacy aliases).

-- Drop old rent_amount check (only rent_plus_referral_pct); new model keeps rent in `rate`.
ALTER TABLE "contracts" DROP CONSTRAINT IF EXISTS "contracts_rent_amount_matches_rule";--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_rent_amount_nonneg"
  CHECK ("rent_amount" IS NULL OR "rent_amount" >= 0);--> statement-breakpoint

-- Backfill discount parts BEFORE any contract cutover (open-period equality path).
-- Default: existing discount → clinic (sales-% behaviour).
UPDATE "service_records"
SET "discount_clinic" = "discount", "discount_shared" = 0
WHERE "discount_clinic" = 0 AND "discount_shared" = 0 AND "discount" > 0;--> statement-breakpoint

-- Profit-split historical rows with discount → shared (partnership shared the cut).
UPDATE "service_records" sr
SET "discount_shared" = sr."discount", "discount_clinic" = 0
FROM "contracts" c
WHERE sr."discount" > 0
  AND c."provider_id" = sr."provider_id"
  AND c."rule_type" = 'profit_split_after_cost'
  AND c."effective_from" <= sr."performed_at"
  AND (c."effective_to" IS NULL OR c."effective_to" > sr."performed_at")
  AND (c."service_category" IS NULL OR c."service_category" IS NOT DISTINCT FROM (
    SELECT sc."category" FROM "service_catalog" sc WHERE sc."id" = sr."service_id"
  ));--> statement-breakpoint

-- Sync total discount = shared + clinic (expand readers).
UPDATE "service_records"
SET "discount" = "discount_shared" + "discount_clinic"
WHERE "discount" IS DISTINCT FROM ("discount_shared" + "discount_clinic");
