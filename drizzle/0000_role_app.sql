-- Custom SQL migration file, put your code below! --

-- نقش runtime اپ — باید قبل از پالیسی‌های RLS وجود داشته باشد.
-- بدون LOGIN و بدون رمز ساخته می‌شود تا رمز داخل فایل migration نباشد؛
-- رمز با `npm run db:provision` از متغیر محیطی APP_DB_PASSWORD ست می‌شود.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lazyass_app') THEN
    CREATE ROLE lazyass_app NOLOGIN;
  END IF;
  -- نام دیتابیس hardcode نشود — هر محیطی نام خودش را دارد
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO lazyass_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO lazyass_app;

-- جدول‌های آینده‌ای که migration با نقش admin می‌سازد
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lazyass_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO lazyass_app;
