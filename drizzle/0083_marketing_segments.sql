-- Phase 3: saved marketing audience segments
CREATE TYPE "public"."marketing_segment_source" AS ENUM('bank', 'patients');--> statement-breakpoint
CREATE TABLE "marketing_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"source" "marketing_segment_source" DEFAULT 'bank' NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_segments_name_length" CHECK (char_length("name") BETWEEN 1 AND 120)
);--> statement-breakpoint
ALTER TABLE "marketing_segments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_segments" ADD CONSTRAINT "marketing_segments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_segments" ADD CONSTRAINT "marketing_segments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_segments_tenant_name" ON "marketing_segments" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "marketing_segments_tenant_source" ON "marketing_segments" USING btree ("tenant_id","source");--> statement-breakpoint
ALTER TABLE "marketing_segments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "marketing_segments_tenant" ON "marketing_segments" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "marketing_segments" TO "lazyass_app";
