-- کد دوحرفی برای لاین‌های چندارائه‌دهنده (تصمیم مالک ۲۰۲۶-۰۸-۰۹):
-- حرف اول = لاین، حرف دوم = ارائه‌دهنده. `FM3046` یعنی فیشالِ محمدی.
--
-- ترتیب تغییر حرف لاین‌ها مهم است: قید یکتای `service_lines_tenant_code` اجازه
-- نمی‌دهد دو لاین هم‌زمان یک حرف داشته باشند، پس اول حرفِ اشغال‌کننده آزاد می‌شود.
UPDATE "service_lines" SET "code" = 'J' WHERE "name" = 'جراحی';--> statement-breakpoint
UPDATE "service_lines" SET "code" = 'S' WHERE "name" = 'اسکالپ و اسکراب';--> statement-breakpoint
UPDATE "service_lines" SET "code" = 'F' WHERE "name" = 'فیشال';--> statement-breakpoint

-- کدهای موجود به قالب تازه می‌روند. **شمارهٔ پرونده دست‌نخورده می‌ماند** — فقط
-- پیشوند عوض می‌شود: `M3046` → `FM3046`، `T1` → `FT1`، `F12` → `SF12`.
-- مبنا `origin_provider_id` است نه حرف فعلیِ کد، چون حرف `F` هم‌زمان مال فاضل
-- (قدیم) و لاین فیشال (جدید) است و تکیه بر رشته آن دو را قاطی می‌کرد.
UPDATE "patients" p
SET "code" = l."code" || pr."code" || substring(p."code" from '[0-9]+$')
FROM "providers" pr
JOIN "service_lines" l ON l."id" = pr."line_id"
WHERE p."origin_provider_id" = pr."id"
  AND pr."code" IS NOT NULL
  AND l."owns_clients"
  AND p."code" ~ '^[A-Za-z]+[0-9]+$'
  AND p."code" <> l."code" || pr."code" || substring(p."code" from '[0-9]+$');
