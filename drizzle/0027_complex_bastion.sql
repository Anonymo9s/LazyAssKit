CREATE INDEX "leads_tenant_phone" ON "leads" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE INDEX "patients_tenant_phone" ON "patients" USING btree ("tenant_id","phone");