-- بانک مخاطبان: آدرس بیرون، نام کامل به‌جای نام کوچک (تصمیم مالک ۲۰۲۶-۰۸-۲۵).
--
-- `region` تکه‌ای از **آدرس** بود، نه نام محله: مقدارهایی مثل
-- `/نمونه/کوچه` و `/۱۲۳۴خ نمونه` و حتی یک کاراکتر کنترلیِ `\x1A`.
-- هزاران مقدار یکتا داشت و مالک آدرس‌ها را نخواست. دسته‌بندیِ واقعی `zone`
-- است که می‌ماند.
--
-- `given_name` فقط اولین واژه را نگه می‌داشت؛ مالک نام و فامیل خواست.
-- `DROP` و `ADD` نه `RENAME`: محتوای قدیمی نامِ ناقص است و باید با ایمپورتِ
-- دوباره پر شود، نه اینکه زیر نام تازه جا بزند.
DROP INDEX IF EXISTS "marketing_contacts_zone_region";--> statement-breakpoint
ALTER TABLE "marketing_contacts" DROP COLUMN IF EXISTS "region";--> statement-breakpoint
ALTER TABLE "marketing_contacts" DROP COLUMN IF EXISTS "given_name";--> statement-breakpoint
ALTER TABLE "marketing_contacts" ADD COLUMN IF NOT EXISTS "full_name" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_contacts_zone" ON "marketing_contacts" USING btree ("tenant_id","zone","gender","age_band");
