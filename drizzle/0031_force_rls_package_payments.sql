-- قاعدهٔ ریپو (از 0024): جدول تازه = FORCE RLS بعلاوهٔ GRANT دستی.
-- GRANT از default privileges آمده بود؛ FORCE را drizzle نمی‌سازد و اینجا می‌آید.
ALTER TABLE "package_payments" FORCE ROW LEVEL SECURITY;
