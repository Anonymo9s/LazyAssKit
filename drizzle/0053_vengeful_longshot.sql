CREATE TYPE "public"."recall_contact_outcome" AS ENUM('answered', 'no_answer', 'switched_off', 'wrong_number', 'callback', 'booked', 'dismissed');--> statement-breakpoint
ALTER TABLE "recall_events" ADD COLUMN "outcome" "recall_contact_outcome";--> statement-breakpoint
ALTER TABLE "recall_events" ADD COLUMN "next_contact_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recall_events" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "recalls" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recalls" ADD CONSTRAINT "recalls_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recalls_tenant_assignee_due" ON "recalls" USING btree ("tenant_id","assignee_id","due_date");--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_outcome_kind_valid" CHECK ("recall_events"."outcome" IS NULL OR ("recall_events"."kind" = 'call' AND "recall_events"."outcome" IN ('answered', 'no_answer', 'switched_off', 'wrong_number', 'callback')) OR ("recall_events"."kind" = 'result' AND "recall_events"."outcome" IN ('booked', 'dismissed')));--> statement-breakpoint
ALTER TABLE "recall_events" ADD CONSTRAINT "recall_events_callback_time_valid" CHECK (("recall_events"."outcome" = 'callback' AND "recall_events"."next_contact_at" IS NOT NULL) OR ("recall_events"."outcome" IS DISTINCT FROM 'callback' AND "recall_events"."next_contact_at" IS NULL));