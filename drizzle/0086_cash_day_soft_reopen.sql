-- ص0: soft reopen for cash_day_closes — keep close history; grant UPDATE.
ALTER TABLE "cash_day_closes" ADD COLUMN "reopened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "reopened_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD COLUMN "reopen_reason" text;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD CONSTRAINT "cash_day_closes_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "cash_day_closes" TO "lazyass_app";
