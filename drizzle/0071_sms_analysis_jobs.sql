-- Vishnu Keeper SMS campaign analysis queue (v2.03).
-- Claimed jobs expire back to pending in app logic (15m TTL); one open job per campaign.
ALTER TABLE "campaigns" ADD COLUMN "keeper_analysis" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "keeper_analyzed_at" timestamp with time zone;--> statement-breakpoint
CREATE TYPE "public"."sms_analysis_job_status" AS ENUM('pending', 'claimed', 'completed', 'failed');--> statement-breakpoint
CREATE TABLE "sms_analysis_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"status" "sms_analysis_job_status" DEFAULT 'pending' NOT NULL,
	"prompt" text NOT NULL,
	"analysis_text" text,
	"claimed_at" timestamp with time zone,
	"claimed_by_token_id" uuid,
	"completed_at" timestamp with time zone,
	"created_by_uid" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" ADD CONSTRAINT "sms_analysis_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" ADD CONSTRAINT "sms_analysis_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" ADD CONSTRAINT "sms_analysis_jobs_claimed_by_token_id_api_tokens_id_fk" FOREIGN KEY ("claimed_by_token_id") REFERENCES "public"."api_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" ADD CONSTRAINT "sms_analysis_jobs_created_by_uid_users_id_fk" FOREIGN KEY ("created_by_uid") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sms_analysis_jobs_open_campaign" ON "sms_analysis_jobs" USING btree ("tenant_id","campaign_id") WHERE status in ('pending', 'claimed');--> statement-breakpoint
CREATE INDEX "sms_analysis_jobs_tenant_status" ON "sms_analysis_jobs" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE POLICY "sms_analysis_jobs_tenant" ON "sms_analysis_jobs" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);
--> statement-breakpoint
ALTER TABLE "sms_analysis_jobs" FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON "sms_analysis_jobs" TO "lazyass_app";
