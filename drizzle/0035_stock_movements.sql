CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"unit_purchase_price" bigint,
	"supplier" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_kind_valid" CHECK ("stock_movements"."kind" IN ('intake', 'adjust', 'correction')),
	CONSTRAINT "stock_movements_qty_nonzero" CHECK ("stock_movements"."qty" <> 0)
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_item_id_consumable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."consumable_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_movements_tenant_item" ON "stock_movements" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE POLICY "stock_movements_tenant" ON "stock_movements" AS PERMISSIVE FOR ALL TO "lazyass_app" USING (tenant_id = current_setting('app.tenant_id')::uuid) WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
-- `drizzle` این دو را نمی‌سازد؛ قاعدهٔ ریپو: جدول تازه = FORCE RLS بعلاوهٔ GRANT دستی
ALTER TABLE "stock_movements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- دفتر حرکت فقط افزودنی است: بدون UPDATE/DELETE تا تاریخچهٔ انبار بازنویسی نشود
GRANT SELECT, INSERT ON "stock_movements" TO lazyass_app;