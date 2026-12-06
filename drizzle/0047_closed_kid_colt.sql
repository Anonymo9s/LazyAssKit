CREATE TABLE "settlement_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlement_adjustments_amount_nonzero" CHECK ("settlement_adjustments"."amount" <> 0)
);
--> statement-breakpoint
ALTER TABLE "settlement_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settlement_adjustments" ADD CONSTRAINT "settlement_adjustments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustments" ADD CONSTRAINT "settlement_adjustments_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustments" ADD CONSTRAINT "settlement_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "settlement_adjustments_tenant_period" ON "settlement_adjustments" USING btree ("tenant_id","period");--> statement-breakpoint
CREATE POLICY "settlement_adjustments_tenant" ON "settlement_adjustments" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- دو خط زیر را `drizzle-kit` تولید نمی‌کند و مهاجرت `0019` هم همین را دستی
-- اضافه کرده بود: بدون `FORCE` پالیسی روی مالکِ جدول اعمال نمی‌شود، و
-- `GRANT ... ON ALL TABLES` مالِ `0002` فقط جدول‌های همان زمان را گرفته بود.
ALTER TABLE "settlement_adjustments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "settlement_adjustments" TO lazyass_app;
