ALTER TABLE "patient_packages" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE INDEX "consumable_usages_tenant_item_created" ON "consumable_usages" USING btree ("tenant_id","item_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_packages_tenant_request" ON "patient_packages" USING btree ("tenant_id","request_key");--> statement-breakpoint
ALTER TABLE "patient_packages" ADD CONSTRAINT "patient_packages_request_pair" CHECK (("patient_packages"."request_key" IS NULL) = ("patient_packages"."request_hash" IS NULL));