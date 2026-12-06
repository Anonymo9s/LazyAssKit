-- Nested service categories + category_id (v2.06 / LAZ-61 ticket 10).
-- Numbering (coord with #25/#31): 0073 = #25 own_line_client; this PR = 0074;
-- #31 rent+profit = 0075+0076. Either merge order works (gap-tolerant journal).
-- Backfill creates flat roots from distinct existing category text; does NOT
-- rename, reprice, or deactivate any service_catalog rows.
CREATE TABLE "service_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_categories_name_length" CHECK (char_length("name") BETWEEN 1 AND 200)
);--> statement-breakpoint
ALTER TABLE "service_catalog" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "service_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_parent_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."service_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_catalog" ADD CONSTRAINT "service_catalog_category_id_service_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."service_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_categories_tenant_parent" ON "service_categories" USING btree ("tenant_id","parent_id");--> statement-breakpoint
CREATE INDEX "service_categories_tenant_sort" ON "service_categories" USING btree ("tenant_id","parent_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "service_categories_tenant_sibling_name" ON "service_categories" USING btree ("tenant_id", COALESCE("parent_id", '00000000-0000-0000-0000-000000000000'::uuid), "name");--> statement-breakpoint
CREATE INDEX "service_catalog_tenant_category_id" ON "service_catalog" USING btree ("tenant_id","category_id");--> statement-breakpoint
ALTER TABLE "service_categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "service_categories_tenant" ON "service_categories" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "service_categories" TO "lazyass_app";--> statement-breakpoint
-- Flat backfill: one root category per distinct non-empty category string per tenant
INSERT INTO "service_categories" ("tenant_id", "parent_id", "name", "sort_order")
SELECT s."tenant_id", NULL, s."category", 0
FROM (
  SELECT DISTINCT "tenant_id", "category"
  FROM "service_catalog"
  WHERE "category" IS NOT NULL AND btrim("category") <> ''
) s;--> statement-breakpoint
UPDATE "service_catalog" sc
SET "category_id" = c."id"
FROM "service_categories" c
WHERE sc."category_id" IS NULL
  AND sc."tenant_id" = c."tenant_id"
  AND c."parent_id" IS NULL
  AND sc."category" IS NOT DISTINCT FROM c."name";
