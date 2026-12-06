-- Phase 2: throttled campaign SMS dispatch after one human approval.
-- Numbered 0082 after master 0079_contract_line_scope and 0081_service_record_over_price.
CREATE TYPE "public"."sms_campaign_dispatch_status" AS ENUM('pending', 'running', 'completed', 'cancelled', 'failed');--> statement-breakpoint
CREATE TABLE "sms_campaign_dispatch_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"status" "sms_campaign_dispatch_status" DEFAULT 'pending' NOT NULL,
	"queue_fingerprint" text NOT NULL,
	"total" integer NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"chunk_size" integer NOT NULL,
	"per_minute" integer NOT NULL,
	"window_started_at" timestamp with time zone,
	"sent_in_window" integer DEFAULT 0 NOT NULL,
	"dry_run" boolean DEFAULT false NOT NULL,
	"approved_by" uuid,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_campaign_dispatch_runs_counts" CHECK (total >= 0 and sent >= 0 and failed >= 0),
	CONSTRAINT "sms_campaign_dispatch_runs_pace" CHECK (chunk_size >= 1 and per_minute >= 1)
);--> statement-breakpoint
ALTER TABLE "sms_campaign_dispatch_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sms_campaign_dispatch_runs" ADD CONSTRAINT "sms_campaign_dispatch_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_campaign_dispatch_runs" ADD CONSTRAINT "sms_campaign_dispatch_runs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_campaign_dispatch_runs" ADD CONSTRAINT "sms_campaign_dispatch_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sms_campaign_dispatch_runs_tenant_campaign" ON "sms_campaign_dispatch_runs" USING btree ("tenant_id","campaign_id","created_at");--> statement-breakpoint
CREATE INDEX "sms_campaign_dispatch_runs_tenant_status" ON "sms_campaign_dispatch_runs" USING btree ("tenant_id","status");--> statement-breakpoint
ALTER TABLE "sms_campaign_dispatch_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sms_campaign_dispatch_runs_tenant" ON "sms_campaign_dispatch_runs" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "sms_campaign_dispatch_runs" TO "lazyass_app";
