-- ص5: late-entry flags on shared till ledger (additive). Prod migrate needs separate owner yes.
ALTER TABLE "cash_ledger_entries" ADD COLUMN "late_entry" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD COLUMN "late_reason" text;--> statement-breakpoint
CREATE INDEX "cash_ledger_tenant_late_day" ON "cash_ledger_entries" ("tenant_id","business_day") WHERE "late_entry" = true AND "voided_at" IS NULL;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "cash_ledger_entries" TO "lazyass_app";
