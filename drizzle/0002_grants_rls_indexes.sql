-- Custom SQL migration file, put your code below! --

-- این فایل عمداً SQL دستی است و معادلی در `schema.ts` ندارد:
-- `schema.ts` تنها منبع حقیقت برای جدول‌ها و پالیسی‌هاست، اما GRANT/REVOKE،
-- FORCE RLS و ایندکس‌های عملکردی اینجا نگهداری می‌شوند.
-- توجه: نقش admin (owner جدول‌ها) باید SUPERUSER یا BYPASSRLS باشد،
-- چون FORCE RLS مالک جدول را هم مشمول پالیسی‌ها می‌کند.

-- ۱) دسترسی جدول‌ها: در 0000 هنوز هیچ جدولی ساخته نشده بود، پس GRANT روی
-- ALL TABLES بی‌اثر بود. اینجا بعد از 0001 دوباره و صریح اعمال می‌شود.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lazyass_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lazyass_app;--> statement-breakpoint

-- ۲) FORCE RLS — بدون آن، مالک جدول از پالیسی‌ها معاف می‌ماند
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "providers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contracts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patients" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "custom_field_defs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_catalog" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "packages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient_packages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consumable_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consumable_usages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "recalls" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settlements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rooms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "appointments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "articles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- ۳) audit_logs فقط append است — اپ نباید بتواند رد ممیزی را دستکاری کند
REVOKE UPDATE, DELETE ON "audit_logs" FROM lazyass_app;--> statement-breakpoint

-- ۴) اپ فقط فیلدهای پروفایل کاربر را به‌روزرسانی می‌کند.
-- تغییر role و password_hash عمداً بسته است و بعداً از مسیر جریان‌های admin
-- (با نقش جدا) انجام می‌شود، نه از runtime اپ.
REVOKE UPDATE ON "users" FROM lazyass_app;--> statement-breakpoint
GRANT UPDATE ("name", "phone", "line_id", "updated_at") ON "users" TO lazyass_app;--> statement-breakpoint

-- ۵) ایندکس tenant_id — هر کوئری اپ با فیلتر RLS روی tenant_id شروع می‌شود
CREATE INDEX IF NOT EXISTS "service_lines_tenant_id_idx" ON "service_lines" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_tenant_id_idx" ON "users" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "providers_tenant_id_idx" ON "providers" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_tenant_id_idx" ON "contracts" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patients_tenant_id_idx" ON "patients" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "custom_field_defs_tenant_id_idx" ON "custom_field_defs" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_catalog_tenant_id_idx" ON "service_catalog" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "packages_tenant_id_idx" ON "packages" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_packages_tenant_id_idx" ON "patient_packages" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_records_tenant_id_idx" ON "service_records" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumable_items_tenant_id_idx" ON "consumable_items" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumable_usages_tenant_id_idx" ON "consumable_usages" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recalls_tenant_id_idx" ON "recalls" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "settlements_tenant_id_idx" ON "settlements" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rooms_tenant_id_idx" ON "rooms" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_tenant_id_idx" ON "appointments" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_tenant_id_idx" ON "audit_logs" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "articles_tenant_id_idx" ON "articles" ("tenant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "api_tokens_tenant_id_idx" ON "api_tokens" ("tenant_id");--> statement-breakpoint

-- ۶) مسیرهای داغ FK و مرتب‌سازی
CREATE INDEX IF NOT EXISTS "patients_origin_line_id_idx" ON "patients" ("origin_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_records_patient_id_idx" ON "service_records" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_records_provider_id_idx" ON "service_records" ("provider_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_records_line_id_idx" ON "service_records" ("line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recalls_patient_id_idx" ON "recalls" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recalls_due_date_idx" ON "recalls" ("due_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consumable_usages_service_record_id_idx" ON "consumable_usages" ("service_record_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_provider_id_idx" ON "contracts" ("provider_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_starts_at_idx" ON "appointments" ("starts_at");
