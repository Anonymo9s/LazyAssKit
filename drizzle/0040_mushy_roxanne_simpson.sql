ALTER TABLE "users" ADD COLUMN "provider_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_provider" UNIQUE("tenant_id","provider_id");--> statement-breakpoint
-- ⚠️ `users` تنها جدولی است که مجوزش **ستونی** است (`0002` بند ۴): بی این خط
-- هر `UPDATE`ی که `provider_id` را بنویسد با `permission denied` می‌شکست.
-- `drizzle-kit` این را تولید نمی‌کند و باید دستی بماند.
GRANT UPDATE ("name", "phone", "line_id", "provider_id", "active", "updated_at") ON "users" TO lazyass_app;
