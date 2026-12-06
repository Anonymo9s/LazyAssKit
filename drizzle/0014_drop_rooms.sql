-- حذف اتاق‌ها (تصمیم مالک ۲۰۲۶-۰۸-۰۹): دسته‌بندی کلینیک بر مبنای لاین است و هر
-- ارائه‌دهنده فضای خودش را دارد، پس اتاق چیزی به تداخل نوبت اضافه نمی‌کرد.
-- ترتیب مهم است: اول ستون وابسته، بعد جدول — `DROP TABLE ... CASCADE` قید را
-- خودش برمی‌دارد ولی ستون یتیم را جا می‌گذارد.
ALTER TABLE "appointments" DROP COLUMN IF EXISTS "room_id";--> statement-breakpoint
DROP TABLE IF EXISTS "rooms" CASCADE;
