ALTER TABLE "appointments" ALTER COLUMN "service_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_note_length" CHECK ("appointments"."note" IS NULL OR char_length("appointments"."note") <= 500);--> statement-breakpoint
-- Owner decision 2026-10-10: a manager may move a payment's cash day. The ledger stays
-- append-only for amount/method/kind; only these two columns become updatable.
GRANT UPDATE ("created_at", "updated_at") ON "payments" TO "lazyass_app";
