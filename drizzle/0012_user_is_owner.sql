ALTER TABLE "users" ADD COLUMN "is_owner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- قدیمی‌ترین مدیرِ هر مستأجر همان کسی است که سیستم را راه انداخته؛ بدون این،
-- بعد از مهاجرت هیچ‌کس اجازهٔ ساخت کاربر و توکن نداشت و سیستم قفل می‌شد.
UPDATE "users" u SET "is_owner" = true
WHERE u."id" = (
  SELECT id FROM "users"
  WHERE "tenant_id" = u."tenant_id" AND "role" = 'management'
  ORDER BY "created_at", "id" LIMIT 1
);--> statement-breakpoint
-- ستون تازه هم مثل بقیه از دست اپ خارج است: ارتقای سطح دسترسی فقط با مهاجرت
-- یا از دیتابیس انجام می‌شود، نه با یک درخواست وب.
REVOKE UPDATE ON "users" FROM lazyass_app;--> statement-breakpoint
GRANT UPDATE ("name", "phone", "line_id", "updated_at") ON "users" TO lazyass_app;
