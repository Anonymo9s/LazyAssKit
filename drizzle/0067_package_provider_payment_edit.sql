ALTER TABLE "packages" ADD COLUMN "provider_id" uuid;--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Owner decision 2026-10-11: a manager edits (amount, method, cheque fields, note) or
-- deletes a cash-ledger row. Every change is audited by the route; kind stays fixed.
GRANT UPDATE ("amount", "method", "due_date", "reference", "note") ON "payments" TO "lazyass_app";--> statement-breakpoint
GRANT DELETE ON "payments" TO "lazyass_app";
