CREATE TYPE "public"."recall_kind" AS ENUM('touch_up', 'repeat');--> statement-breakpoint
DROP INDEX "recalls_service_record_unique";--> statement-breakpoint
ALTER TABLE "recalls" ADD COLUMN "kind" "recall_kind" DEFAULT 'repeat' NOT NULL;--> statement-breakpoint
ALTER TABLE "service_catalog" ADD COLUMN "touch_up_days" integer;--> statement-breakpoint
ALTER TABLE "service_catalog" ADD COLUMN "repeat_days" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "recalls_service_record_kind_unique" ON "recalls" USING btree ("service_record_id","kind") WHERE service_record_id is not null;--> statement-breakpoint
ALTER TABLE "service_catalog" ADD CONSTRAINT "service_catalog_touch_up_positive" CHECK ("service_catalog"."touch_up_days" IS NULL OR "service_catalog"."touch_up_days" > 0);--> statement-breakpoint
ALTER TABLE "service_catalog" ADD CONSTRAINT "service_catalog_repeat_positive" CHECK ("service_catalog"."repeat_days" IS NULL OR "service_catalog"."repeat_days" > 0);--> statement-breakpoint
-- دستی: دادهٔ ستون قدیمی به `repeat_days` می‌رود. `recall_interval_days` همان
-- «فاصلهٔ یادآوری» تک‌مقداری بود، یعنی دقیقاً همان نوبتِ تکرار. ستون قدیمی در
-- مهاجرت بعدی حذف می‌شود تا اگر این یکی نیمه‌کاره ماند، داده‌ای گم نشود.
UPDATE "service_catalog" SET "repeat_days" = "recall_interval_days"
WHERE "recall_interval_days" IS NOT NULL AND "recall_interval_days" > 0;
