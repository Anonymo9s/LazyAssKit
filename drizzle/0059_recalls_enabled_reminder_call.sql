ALTER TABLE "appointments" ADD COLUMN "reminder_call" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "reminder_call_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "reminder_call_by" uuid;--> statement-breakpoint
ALTER TABLE "service_lines" ADD COLUMN "recalls_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_reminder_call_by_users_id_fk" FOREIGN KEY ("reminder_call_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_reminder_call_valid" CHECK ("appointments"."reminder_call" IS NULL OR "appointments"."reminder_call" IN ('reminded', 'no_answer'));