-- Package cash with no responsible provider is clinic share. A closed period
-- needs one settlement row that is not tied to a provider; the ordinary unique
-- constraint allows many NULLs, so the partial index keeps a single clinic row.
ALTER TABLE "settlements" ALTER COLUMN "provider_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "settlements_tenant_clinic_period" ON "settlements" ("tenant_id", "period") WHERE "provider_id" IS NULL;--> statement-breakpoint
-- Cheque and credit package instalments may carry a due date. Existing rows
-- have none and stay out of provider settlement until a date is set. Cash
-- methods cannot carry a due date. Table-level grants already cover the new
-- column (default privileges on package_payments).
ALTER TABLE "package_payments" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "package_payments" ADD CONSTRAINT "package_payments_due_date_method" CHECK ("due_date" IS NULL OR "method" IN ('cheque', 'credit'));--> statement-breakpoint
CREATE INDEX "package_payments_tenant_due" ON "package_payments" ("tenant_id", "due_date") WHERE "due_date" IS NOT NULL;
