ALTER TABLE "service_records" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "service_records" ADD COLUMN "confirmed_by" uuid;--> statement-breakpoint
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_records_pending_confirm" ON "service_records" USING btree ("tenant_id","performed_at") WHERE "service_records"."confirmed_at" is null;--> statement-breakpoint
-- رکوردهای موجود پیش از این قاعده ثبت شده‌اند؛ بدون این، هر نوبت گذشته یک‌شبه
-- «تأیید نشده» و تسویه‌ناپذیر می‌شد. `confirmed_by` خالی می‌ماند: تأییدکننده‌ای
-- در کار نبوده و جعل نامش بدتر از خالی‌بودنش است.
UPDATE "service_records" SET "confirmed_at" = "created_at" WHERE "confirmed_at" IS NULL;