ALTER TABLE "package_payments" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "package_payments" ADD COLUMN "request_hash" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "package_payments_tenant_request" ON "package_payments" USING btree ("tenant_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_tenant_request" ON "payments" USING btree ("tenant_id","request_key");--> statement-breakpoint
ALTER TABLE "package_payments" ADD CONSTRAINT "package_payments_request_pair" CHECK (("package_payments"."request_key" IS NULL) = ("package_payments"."request_hash" IS NULL));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_request_pair" CHECK (("payments"."request_key" IS NULL) = ("payments"."request_hash" IS NULL));