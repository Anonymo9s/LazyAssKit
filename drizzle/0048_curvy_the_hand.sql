CREATE TABLE "past_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid,
	"patient_name" text,
	"performed_on" date NOT NULL,
	"provider_name" text NOT NULL,
	"provider_id" uuid,
	"line_id" uuid,
	"service_id" uuid,
	"service_text" text,
	"amount" bigint DEFAULT 0 NOT NULL,
	"discount" bigint DEFAULT 0 NOT NULL,
	"paid_amount" bigint DEFAULT 0 NOT NULL,
	"payment_method" text,
	"source" text NOT NULL,
	"source_key" text NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "past_services_source_key" UNIQUE("tenant_id","source","source_key")
);
--> statement-breakpoint
ALTER TABLE "past_services" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "past_services" ADD CONSTRAINT "past_services_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_services" ADD CONSTRAINT "past_services_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_services" ADD CONSTRAINT "past_services_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_services" ADD CONSTRAINT "past_services_line_id_service_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."service_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_services" ADD CONSTRAINT "past_services_service_id_service_catalog_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service_catalog"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "past_services_tenant_performed" ON "past_services" USING btree ("tenant_id","performed_on");--> statement-breakpoint
CREATE INDEX "past_services_tenant_patient" ON "past_services" USING btree ("tenant_id","patient_id");--> statement-breakpoint
CREATE POLICY "past_services_tenant" ON "past_services" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- `drizzle-kit` این دو خط را برای جدول تازه نمی‌سازد (همان تلهٔ `0019` و `0047`):
-- بدون `FORCE` پالیسی روی مالکِ جدول اعمال نمی‌شود، و `GRANT ... ON ALL TABLES`
-- مالِ `0002` فقط جدول‌های همان زمان را گرفته بود.
ALTER TABLE "past_services" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "past_services" TO lazyass_app;
