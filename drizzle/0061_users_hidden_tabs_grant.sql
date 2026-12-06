-- ⚠️ `users` تنها جدولی است که مجوزش **ستونی** است (`0002` بند ۴): بدون این خط
-- `PATCH /users/:id` با `hiddenTabs` به `permission denied` می‌خورد.
-- `drizzle-kit` این را تولید نمی‌کند و باید دستی بماند.
GRANT UPDATE ("name", "phone", "line_id", "provider_id", "active", "hidden_tabs", "updated_at") ON "users" TO lazyass_app;--> statement-breakpoint
-- حذفِ واقعیِ حسابِ بی‌سابقه (`DELETE /users/:id?hard=1`، v1.87)؛ حسابِ سابقه‌دار
-- را قیدهای `FK` همچنان با `23503` نگه می‌دارند.
GRANT DELETE ON "users" TO lazyass_app;
