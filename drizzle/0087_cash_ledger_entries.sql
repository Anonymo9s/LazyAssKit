-- ص1 shared till ledger — single source of truth after cutover (default off).
CREATE TYPE "public"."cash_ledger_source" AS ENUM('payments', 'package_payments', 'prepaid', 'service_record', 'manual');--> statement-breakpoint
CREATE TABLE "cash_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_day" date NOT NULL,
	"kind" "payment_kind" DEFAULT 'payment' NOT NULL,
	"method" "payment_method",
	"amount" bigint NOT NULL,
	"appointment_id" uuid,
	"patient_package_id" uuid,
	"service_record_id" uuid,
	"source" "cash_ledger_source" NOT NULL,
	"source_id" uuid,
	"request_key" uuid,
	"request_hash" text,
	"backfill_key" text,
	"due_date" date,
	"reference" text,
	"note" text,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_ledger_amount_positive" CHECK ("amount" > 0),
	CONSTRAINT "cash_ledger_method_matches_kind" CHECK (("kind" = 'discount') = ("method" IS NULL)),
	CONSTRAINT "cash_ledger_request_pair" CHECK (("request_key" IS NULL) = ("request_hash" IS NULL)),
	CONSTRAINT "cash_ledger_due_date_matches_method" CHECK (("method" in ('cheque', 'credit')) = ("due_date" IS NOT NULL))
);--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_patient_package_id_patient_packages_id_fk" FOREIGN KEY ("patient_package_id") REFERENCES "public"."patient_packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_service_record_id_service_records_id_fk" FOREIGN KEY ("service_record_id") REFERENCES "public"."service_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" ADD CONSTRAINT "cash_ledger_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_ledger_tenant_day" ON "cash_ledger_entries" USING btree ("tenant_id","business_day");--> statement-breakpoint
CREATE INDEX "cash_ledger_tenant_appointment" ON "cash_ledger_entries" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_ledger_tenant_request" ON "cash_ledger_entries" USING btree ("tenant_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_ledger_tenant_backfill" ON "cash_ledger_entries" USING btree ("tenant_id","backfill_key");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_ledger_tenant_source_active" ON "cash_ledger_entries" USING btree ("tenant_id","source","source_id") WHERE "voided_at" is null and "source_id" is not null;--> statement-breakpoint
ALTER TABLE "cash_ledger_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "cash_ledger_entries_tenant" ON "cash_ledger_entries" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "cash_ledger_entries" TO "lazyass_app";
