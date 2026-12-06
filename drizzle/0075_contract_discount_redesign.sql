-- LAZ-67: composable rent + sales/profit % contracts; dual discount columns.
-- Stack: after #29 nested categories (0074). Reclaims numbers previously claimed by obsolete #31.
-- ADD VALUE must run outside a multi-statement transaction that references the new labels
-- in CHECKs — constraint rewrite is 0076.

ALTER TYPE "public"."contract_rule_type" ADD VALUE IF NOT EXISTS 'rent';--> statement-breakpoint
ALTER TYPE "public"."contract_rule_type" ADD VALUE IF NOT EXISTS 'sales_pct';--> statement-breakpoint
ALTER TYPE "public"."contract_rule_type" ADD VALUE IF NOT EXISTS 'profit_pct';--> statement-breakpoint

-- Dual discount amounts (rial). Legacy `discount` stays as total = shared + clinic.
ALTER TABLE "service_records" ADD COLUMN "discount_shared" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "service_records" ADD COLUMN "discount_clinic" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_discount_shared_nonneg" CHECK ("discount_shared" >= 0);--> statement-breakpoint
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_discount_clinic_nonneg" CHECK ("discount_clinic" >= 0);--> statement-breakpoint
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_discount_parts_lte_amount" CHECK ("discount_shared" + "discount_clinic" <= "amount");--> statement-breakpoint

-- Optional structured category scope for percent contracts (deepest leaf wins in engine).
ALTER TABLE "contracts" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_category_id_service_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."service_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contracts_tenant_category_id" ON "contracts" USING btree ("tenant_id","category_id");
