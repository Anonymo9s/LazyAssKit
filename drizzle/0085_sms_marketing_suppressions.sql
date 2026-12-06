-- Phase 5: marketing SMS opt-out / blacklist
CREATE TABLE "sms_marketing_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"phone" text NOT NULL,
	"reason" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_marketing_suppressions_phone_shape" CHECK ("phone" ~ '^09[0-9]{9}$')
);--> statement-breakpoint
ALTER TABLE "sms_marketing_suppressions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sms_marketing_suppressions" ADD CONSTRAINT "sms_marketing_suppressions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_marketing_suppressions" ADD CONSTRAINT "sms_marketing_suppressions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sms_marketing_suppressions_tenant_phone" ON "sms_marketing_suppressions" USING btree ("tenant_id","phone");--> statement-breakpoint
ALTER TABLE "sms_marketing_suppressions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sms_marketing_suppressions_tenant" ON "sms_marketing_suppressions" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "sms_marketing_suppressions" TO "lazyass_app";
