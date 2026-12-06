CREATE TABLE "cash_day_closes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"closed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cash_day_closes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD CONSTRAINT "cash_day_closes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_day_closes" ADD CONSTRAINT "cash_day_closes_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_day_closes_tenant_day" ON "cash_day_closes" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE POLICY "cash_day_closes_tenant" ON "cash_day_closes" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- Drizzle generates ENABLE RLS. Runtime isolation also requires FORCE and grants.
ALTER TABLE "cash_day_closes" FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON "cash_day_closes" TO "lazyass_app";
