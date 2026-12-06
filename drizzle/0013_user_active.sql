ALTER TABLE "users" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
-- `active` تنها ستون تازه‌ای است که اپ اجازهٔ نوشتنش را دارد؛ `role`، `is_owner`
-- و `password_hash` همچنان بیرون از دسترس می‌مانند (ارتقای سطح دسترسی از وب ممکن نباشد).
REVOKE UPDATE ON "users" FROM lazyass_app;--> statement-breakpoint
GRANT UPDATE ("name", "phone", "line_id", "active", "updated_at") ON "users" TO lazyass_app;
