CREATE TYPE "public"."payment_kind" AS ENUM('payment', 'discount');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('pos', 'cash', 'transfer', 'credit');--> statement-breakpoint
ALTER TYPE "public"."appointment_status" ADD VALUE 'arrived';--> statement-breakpoint
ALTER TYPE "public"."appointment_status" ADD VALUE 'in_visit';--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"kind" "payment_kind" DEFAULT 'payment' NOT NULL,
	"method" "payment_method",
	"amount" bigint NOT NULL,
	"sms_receipt" boolean DEFAULT false NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "service_recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_recipes_unique" UNIQUE("tenant_id","service_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "service_recipes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "visit_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "visit_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "consumable_items" ADD COLUMN "purchase_unit" text;--> statement-breakpoint
ALTER TABLE "consumable_items" ADD COLUMN "pack_ratio" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "consumable_items" ADD COLUMN "stock" numeric(14, 3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "consumable_items" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "consumable_items" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "service_records" ADD COLUMN "appointment_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_recipes" ADD CONSTRAINT "service_recipes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_recipes" ADD CONSTRAINT "service_recipes_service_id_service_catalog_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service_catalog"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_recipes" ADD CONSTRAINT "service_recipes_item_id_consumable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."consumable_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_tenant_appointment" ON "payments" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "payments_tenant" ON "payments" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "service_recipes_tenant" ON "service_recipes" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- چهار خط زیر را `drizzle-kit` تولید نمی‌کند: بدون `FORCE` پالیسی روی مالکِ
-- جدول اعمال نمی‌شود، و `GRANT ... ON ALL TABLES` مال `0002` فقط جدول‌های همان
-- زمان را گرفته بود.
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "payments" TO lazyass_app;--> statement-breakpoint
ALTER TABLE "service_recipes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "service_recipes" TO lazyass_app;