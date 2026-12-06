-- T-21 patient wallet phase 1 — additive; flag OFF keeps app inert. No prod enable here.
ALTER TYPE "public"."cash_ledger_source" ADD VALUE IF NOT EXISTS 'wallet_topup';--> statement-breakpoint
ALTER TYPE "public"."cash_ledger_source" ADD VALUE IF NOT EXISTS 'wallet_refund';--> statement-breakpoint
CREATE TYPE "public"."patient_wallet_kind" AS ENUM('topup', 'apply', 'refund', 'forfeit', 'adjust', 'transfer_in', 'transfer_out');--> statement-breakpoint
CREATE TABLE "patient_wallet_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"kind" "patient_wallet_kind" NOT NULL,
	"amount" bigint NOT NULL,
	"appointment_id" uuid,
	"visit_id" uuid,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" uuid NOT NULL,
	CONSTRAINT "patient_wallet_amount_sign" CHECK ((
		("kind" in ('topup', 'transfer_in') and "amount" > 0) or
		("kind" in ('apply', 'refund', 'forfeit', 'transfer_out') and "amount" < 0) or
		("kind" = 'adjust' and "amount" <> 0)
	))
);--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ADD CONSTRAINT "patient_wallet_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ADD CONSTRAINT "patient_wallet_entries_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ADD CONSTRAINT "patient_wallet_entries_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ADD CONSTRAINT "patient_wallet_entries_visit_id_appointments_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" ADD CONSTRAINT "patient_wallet_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "patient_wallet_tenant_patient" ON "patient_wallet_entries" USING btree ("tenant_id","patient_id");--> statement-breakpoint
CREATE INDEX "patient_wallet_tenant_appointment" ON "patient_wallet_entries" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_wallet_tenant_idempotency" ON "patient_wallet_entries" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
ALTER TABLE "patient_wallet_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "patient_wallet_entries_tenant" ON "patient_wallet_entries" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "patient_wallet_entries" TO "lazyass_app";--> statement-breakpoint
-- Append-only amounts/kinds; only earmark clear (appointment_id → NULL) may UPDATE.
CREATE OR REPLACE FUNCTION patient_wallet_entries_immutability() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'patient_wallet_entries are append-only (DELETE forbidden)';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.visit_id IS DISTINCT FROM OLD.visit_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'patient_wallet_entries are append-only (immutable columns)';
  END IF;
  IF NOT (OLD.appointment_id IS NOT NULL AND NEW.appointment_id IS NULL) THEN
    IF NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
      RAISE EXCEPTION 'patient_wallet_entries earmark may only clear appointment_id to NULL';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER patient_wallet_entries_no_mutate
  BEFORE UPDATE OR DELETE ON patient_wallet_entries
  FOR EACH ROW EXECUTE FUNCTION patient_wallet_entries_immutability();
