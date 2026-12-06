-- Partial patient file at booking (LAZ-36 / v2.04).
-- Existing rows stay complete; new booking can create partial (name+phone only).
CREATE TYPE "public"."patient_file_status" AS ENUM('partial', 'complete');--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "file_status" "patient_file_status" DEFAULT 'complete' NOT NULL;--> statement-breakpoint
CREATE INDEX "patients_tenant_file_status" ON "patients" USING btree ("tenant_id","file_status");
