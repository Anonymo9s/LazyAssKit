-- LAZ-86: over-price guard — persist explanation + catalog snapshot when
-- entered amount exceeds current catalog price. Additive only; existing rows
-- stay null (not backfilled). GRANT/RLS unchanged (table-level).
ALTER TABLE "service_records" ADD COLUMN "over_price_explanation" text;--> statement-breakpoint
ALTER TABLE "service_records" ADD COLUMN "over_price_catalog_amount" bigint;--> statement-breakpoint
CREATE INDEX "service_records_over_price" ON "service_records" USING btree ("tenant_id","performed_at") WHERE "over_price_explanation" is not null;
