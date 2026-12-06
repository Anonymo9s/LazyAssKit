-- `IF NOT EXISTS` روی `ADD VALUE` دستی اضافه شده (`drizzle-kit` تولیدش نمی‌کند).
-- بدون آن، اجرای دوبارهٔ این فایل روی پایگاهی که مقدارها را دارد ولی ردیف
-- دفترش را ندارد، با `enum label already exists` می‌شکند — و آن حالت با هر
-- برگرداندنِ نیمه‌کارهٔ دستی ساخته می‌شود.
ALTER TYPE "public"."lead_source" ADD VALUE IF NOT EXISTS 'sms';--> statement-breakpoint
ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'campaign';--> statement-breakpoint
ALTER TYPE "public"."sms_status" ADD VALUE IF NOT EXISTS 'sending';--> statement-breakpoint
CREATE TABLE "marketing_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mobile" text NOT NULL,
	"given_name" text,
	"gender" text NOT NULL,
	"age_band" text NOT NULL,
	"zone" text NOT NULL,
	"region" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_contacts_tenant_mobile" UNIQUE("tenant_id","mobile"),
	CONSTRAINT "marketing_contacts_mobile_shape" CHECK ("marketing_contacts"."mobile" ~ '^09[0-9]{9}$'),
	CONSTRAINT "marketing_contacts_gender" CHECK ("marketing_contacts"."gender" in ('male', 'female'))
);
--> statement-breakpoint
ALTER TABLE "marketing_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sms_inbound" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"line_number" text,
	"from_phone" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"dedup_key" text NOT NULL,
	"matched_campaign_id" uuid,
	"lead_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_inbound_tenant_dedup" UNIQUE("tenant_id","dedup_key")
);
--> statement-breakpoint
ALTER TABLE "sms_inbound" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "cta_code" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "audience" jsonb;--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD COLUMN "line_number" text;--> statement-breakpoint
ALTER TABLE "marketing_contacts" ADD CONSTRAINT "marketing_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_inbound" ADD CONSTRAINT "sms_inbound_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_inbound" ADD CONSTRAINT "sms_inbound_matched_campaign_id_campaigns_id_fk" FOREIGN KEY ("matched_campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_inbound" ADD CONSTRAINT "sms_inbound_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_contacts_segment" ON "marketing_contacts" USING btree ("tenant_id","gender","age_band","zone","mobile");--> statement-breakpoint
CREATE INDEX "marketing_contacts_zone_region" ON "marketing_contacts" USING btree ("tenant_id","zone","region");--> statement-breakpoint
CREATE INDEX "sms_inbound_tenant_received" ON "sms_inbound" USING btree ("tenant_id","received_at");--> statement-breakpoint
CREATE INDEX "sms_inbound_tenant_campaign" ON "sms_inbound" USING btree ("tenant_id","matched_campaign_id");--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD CONSTRAINT "sms_outbox_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaigns_tenant_cta_active" ON "campaigns" USING btree ("tenant_id","cta_code") WHERE cta_code is not null and active;--> statement-breakpoint
CREATE UNIQUE INDEX "sms_outbox_campaign_phone_unique" ON "sms_outbox" USING btree ("tenant_id","campaign_id","to_phone") WHERE campaign_id is not null;--> statement-breakpoint
CREATE POLICY "marketing_contacts_tenant" ON "marketing_contacts" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "sms_inbound_tenant" ON "sms_inbound" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- بدون `FORCE` پالیسی روی مالکِ جدول اعمال نمی‌شود، و `GRANT ... ON ALL TABLES`
-- مالِ `0002` فقط جدول‌های همان زمان را گرفته بود. `db:check` بدون این دو قرمز می‌شود.
ALTER TABLE "marketing_contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "marketing_contacts" TO lazyass_app;--> statement-breakpoint
ALTER TABLE "sms_inbound" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "sms_inbound" TO lazyass_app;
