-- Phase 4: indexes aiding patient SMS audience filters (birth age / phone / origin line)
CREATE INDEX IF NOT EXISTS "patients_tenant_birth_date" ON "patients" USING btree ("tenant_id","birth_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_records_tenant_patient_confirmed" ON "service_records" USING btree ("tenant_id","patient_id","confirmed_at");
