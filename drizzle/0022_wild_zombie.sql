CREATE TABLE "package_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"sessions" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "package_items_unique" UNIQUE("tenant_id","package_id","service_id"),
	CONSTRAINT "package_items_sessions_positive" CHECK ("package_items"."sessions" > 0)
);
--> statement-breakpoint
ALTER TABLE "package_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "packages" ALTER COLUMN "service_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "packages" ALTER COLUMN "sessions_total" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "packages" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "items_at_sale" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_service_id_service_catalog_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service_catalog"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "package_items_tenant" ON "package_items" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
ALTER TABLE "package_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "package_items" TO lazyass_app;--> statement-breakpoint
-- دوره‌های موجود تک‌خدمتی‌اند؛ هرکدام یک قلم می‌شوند تا از فردا فقط یک منبع
-- حقیقت وجود داشته باشد و کد دو مسیر موازی نگه ندارد
INSERT INTO "package_items" ("tenant_id", "package_id", "service_id", "sessions")
SELECT "tenant_id", "id", "service_id", "sessions_total" FROM "packages"
WHERE "service_id" IS NOT NULL AND "sessions_total" > 0;--> statement-breakpoint
-- دورهٔ فروخته‌شده هم snapshot قلمش را می‌گیرد، وگرنه مصرفش قابل تفکیک نبود
UPDATE "patient_packages" pp
SET "items_at_sale" = jsonb_build_array(
  jsonb_build_object('serviceId', p."service_id", 'sessions', pp."sessions_at_sale")
)
FROM "packages" p
WHERE p."id" = pp."package_id" AND p."service_id" IS NOT NULL AND pp."items_at_sale" = '[]'::jsonb;