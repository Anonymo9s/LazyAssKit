ALTER TYPE "public"."sms_kind" ADD VALUE IF NOT EXISTS 'waitlist_offer';--> statement-breakpoint
CREATE TYPE "public"."waitlist_status" AS ENUM('waiting', 'offered', 'accepted', 'canceled');--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "lot_code" text;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE "stock_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"lot_code" text,
	"expires_at" timestamp with time zone,
	"qty_remaining" numeric(14, 3) NOT NULL,
	"intake_movement_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_lots_qty_non_negative" CHECK ("stock_lots"."qty_remaining" >= 0)
);--> statement-breakpoint
ALTER TABLE "consumable_usages" ADD COLUMN "stock_lot_id" uuid;--> statement-breakpoint
ALTER TABLE "patient_photos" ADD COLUMN "appointment_id" uuid;--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD COLUMN "waitlist_id" uuid;--> statement-breakpoint
CREATE TABLE "waitlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"service_id" uuid,
	"provider_id" uuid,
	"note" text,
	"status" "waitlist_status" DEFAULT 'waiting' NOT NULL,
	"offered_starts_at" timestamp with time zone,
	"offered_ends_at" timestamp with time zone,
	"appointment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waitlist_note_length" CHECK ("waitlist_entries"."note" IS NULL OR char_length("waitlist_entries"."note") <= 500)
);--> statement-breakpoint
ALTER TABLE "stock_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_item_id_consumable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."consumable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_intake_movement_id_stock_movements_id_fk" FOREIGN KEY ("intake_movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consumable_usages" ADD CONSTRAINT "consumable_usages_stock_lot_id_stock_lots_id_fk" FOREIGN KEY ("stock_lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_photos" ADD CONSTRAINT "patient_photos_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_outbox" ADD CONSTRAINT "sms_outbox_waitlist_id_waitlist_entries_id_fk" FOREIGN KEY ("waitlist_id") REFERENCES "public"."waitlist_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_service_id_service_catalog_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service_catalog"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_lots_tenant_item_expiry" ON "stock_lots" USING btree ("tenant_id","item_id","expires_at");--> statement-breakpoint
CREATE INDEX "consumable_usages_tenant_lot" ON "consumable_usages" USING btree ("tenant_id","stock_lot_id");--> statement-breakpoint
CREATE INDEX "patient_photos_tenant_appointment" ON "patient_photos" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sms_outbox_waitlist_unique" ON "sms_outbox" USING btree ("waitlist_id") WHERE waitlist_id is not null;--> statement-breakpoint
CREATE INDEX "waitlist_tenant_status_created" ON "waitlist_entries" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "waitlist_tenant_phone" ON "waitlist_entries" USING btree ("tenant_id","phone");--> statement-breakpoint
ALTER TABLE "stock_lots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "waitlist_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "stock_lots_tenant" ON "stock_lots" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "waitlist_entries_tenant" ON "waitlist_entries" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "stock_lots" TO "lazyass_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "waitlist_entries" TO "lazyass_app";