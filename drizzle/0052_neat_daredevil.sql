CREATE TYPE "public"."recall_event_kind" AS ENUM('call', 'sms', 'whatsapp', 'result');--> statement-breakpoint
CREATE TYPE "public"."recall_state" AS ENUM('open', 'snoozed', 'booked', 'dismissed');--> statement-breakpoint
CREATE TABLE "recall_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"recall_id" uuid NOT NULL,
	"kind" "recall_event_kind" NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recall_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "recalls" ADD COLUMN "state" "recall_state";--> statement-breakpoint
UPDATE "recalls"
SET "state" = CASE
	WHEN "status" = 'booked' THEN 'booked'::"recall_state"
	WHEN "status" = 'dismissed' THEN 'dismissed'::"recall_state"
	ELSE 'open'::"recall_state"
END;--> statement-breakpoint
INSERT INTO "recall_events" ("tenant_id", "recall_id", "kind", "note", "created_at", "updated_at")
SELECT
	"tenant_id",
	"id",
	CASE
		WHEN "status" = 'called' THEN 'call'::"recall_event_kind"
		WHEN "status" = 'sms_sent' THEN 'sms'::"recall_event_kind"
		ELSE 'result'::"recall_event_kind"
	END,
	CASE WHEN "status" = 'notified' THEN 'انتقال از وضعیت پیشین: اطلاع داده شد' ELSE NULL END,
	"updated_at",
	"updated_at"
FROM "recalls"
WHERE "status" IN ('notified', 'called', 'sms_sent');--> statement-breakpoint
ALTER TABLE "recalls" ALTER COLUMN "state" SET DEFAULT 'open';--> statement-breakpoint
ALTER TABLE "recalls" ALTER COLUMN "state" SET NOT NULL;--> statement-breakpoint
DROP INDEX "recalls_tenant_patient_rebook_unique";--> statement-breakpoint
ALTER TABLE "recalls" DROP COLUMN "status";--> statement-breakpoint
DROP TYPE "public"."recall_status";--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_recall_id_recalls_id_fk" FOREIGN KEY ("recall_id") REFERENCES "public"."recalls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recall_events_tenant_recall_created" ON "recall_events" USING btree ("tenant_id","recall_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "recalls_tenant_patient_rebook_unique" ON "recalls" USING btree ("tenant_id","patient_id") WHERE kind = 'rebook' and state in ('open', 'snoozed');--> statement-breakpoint
CREATE POLICY "recall_events_tenant" ON "recall_events" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "recall_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "recall_events" TO lazyass_app;
