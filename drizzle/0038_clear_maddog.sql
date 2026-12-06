ALTER TABLE "consumable_items" ADD COLUMN "min_stock" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "service_catalog" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "service_lines" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "consumable_items" ADD CONSTRAINT "consumable_items_min_stock_non_negative" CHECK ("consumable_items"."min_stock" IS NULL OR "consumable_items"."min_stock" >= 0);