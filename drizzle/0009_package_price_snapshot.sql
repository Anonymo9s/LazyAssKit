-- snapshot قیمت و تعداد جلسات هنگام فروش دوره.
-- ستون‌ها اول nullable اضافه می‌شوند تا ردیف‌های موجود از `packages` پر شوند،
-- بعد NOT NULL می‌گیرند؛ افزودن مستقیمِ NOT NULL روی جدول پرداده می‌شکند.
ALTER TABLE "patient_packages" ADD COLUMN "price_at_sale" bigint;--> statement-breakpoint
ALTER TABLE "patient_packages" ADD COLUMN "sessions_at_sale" integer;--> statement-breakpoint
UPDATE "patient_packages" pp
SET "price_at_sale" = p."price", "sessions_at_sale" = p."sessions_total"
FROM "packages" p
WHERE p."id" = pp."package_id";--> statement-breakpoint
ALTER TABLE "patient_packages" ALTER COLUMN "price_at_sale" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_packages" ALTER COLUMN "sessions_at_sale" SET NOT NULL;
