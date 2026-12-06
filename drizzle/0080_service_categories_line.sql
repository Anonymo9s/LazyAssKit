-- Flat, line-scoped service categories (LAZ-85 follow-up / Owner 2026-11-23).
-- Numbering: #43 owns 0079_contract_line_scope; this PR adds 0080 (gap-tolerant).
-- Additive: adds line_id (nullable until prepare script assigns). Keeps parent_id
-- column for backward-compatible reads but app/API reject nesting; prepare script
-- nulls parent_id. Does NOT rename/reprice/deactivate services.
ALTER TABLE "service_categories" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_line_id_service_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."service_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_categories_tenant_line" ON "service_categories" USING btree ("tenant_id","line_id");--> statement-breakpoint
CREATE INDEX "service_categories_tenant_line_sort" ON "service_categories" USING btree ("tenant_id","line_id","sort_order");--> statement-breakpoint
-- Unique name per line (NULL line_id rows share one bucket until backfill)
DROP INDEX IF EXISTS "service_categories_tenant_sibling_name";--> statement-breakpoint
CREATE UNIQUE INDEX "service_categories_tenant_line_name" ON "service_categories" USING btree ("tenant_id", COALESCE("line_id", '00000000-0000-0000-0000-000000000000'::uuid), "name");
