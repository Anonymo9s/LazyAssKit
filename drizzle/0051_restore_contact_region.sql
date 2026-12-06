-- `region` برگشت (تصمیم مالک ۲۰۲۶-۰۸-۲۵، همان روزِ حذفش در `0050`).
--
-- ⚠️ محتوای این ستون **نام تمیز محله نیست** — تکه‌ای از آدرسِ مبدأ است
-- (`/نمونه/کوچه`، `/۱۲۳۴خ نمونه`، و در نمونه‌ای یک کاراکتر کنترلیِ
-- `\x1A`). هزاران مقدار یکتا دارد. هر مصرف‌کننده‌ای باید انتظار متن آشفته
-- داشته باشد؛ دسته‌بندیِ قابل‌اتکا `zone` است.
--
-- ستون خالی اضافه می‌شود و با ایمپورتِ دوباره پر می‌شود — `0050` مقدارها را
-- انداخته و راهی برای بازیابی‌شان از خودِ پایگاه نیست.
ALTER TABLE "marketing_contacts" ADD COLUMN IF NOT EXISTS "region" text;--> statement-breakpoint
DROP INDEX IF EXISTS "marketing_contacts_zone";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_contacts_zone_region" ON "marketing_contacts" USING btree ("tenant_id","zone","region");
