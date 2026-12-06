-- LAZ-67 / LAZ-69: dual discount snapshot on package sale (markdown default = shared).
-- price_at_sale stays the net sale ceiling for installments; parts are audit/reporting.

ALTER TABLE "patient_packages" ADD COLUMN "discount_shared" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "discount_clinic" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_discount_shared_nonneg" CHECK ("discount_shared" >= 0);--> statement-breakpoint
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_discount_clinic_nonneg" CHECK ("discount_clinic" >= 0);
