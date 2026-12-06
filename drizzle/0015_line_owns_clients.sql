-- مالکیت مشتری به **لاین** برگشت (تصمیم مالک ۲۰۲۶-۰۸-۰۹).
-- فقط سه لاین مالکیت مستقل دارند؛ مشتری بقیه مال خودِ کلینیک است.
ALTER TABLE "service_lines" ADD COLUMN "owns_clients" boolean DEFAULT false NOT NULL;--> statement-breakpoint

UPDATE "service_lines" SET "owns_clients" = true
WHERE "name" IN ('لیزر', 'فیشال', 'اسکالپ و اسکراب');--> statement-breakpoint

-- مشتریِ لاینِ بدون مالکیت مستقل، مشتری کلینیک است — نه مال آن لاین.
-- بدون این، مالکیتِ به‌ارث‌رسیده از مدل قبلی (که per-شخص بود) قاعدهٔ صددرصد را
-- به لاین‌هایی می‌داد که مالک نیستند.
UPDATE "patients" SET "origin_line_id" = NULL
WHERE "origin_line_id" IS NOT NULL
  AND "origin_line_id" NOT IN (SELECT "id" FROM "service_lines" WHERE "owns_clients");
