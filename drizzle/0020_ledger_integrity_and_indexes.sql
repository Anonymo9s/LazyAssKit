-- یکپارچگی دفتر نقدی و قیدهای انبار (بازبینی ۲۰۲۶-۰۸-۱۰).
-- هیچ ستون یا جدولی اضافه نمی‌شود؛ فقط قواعدی که تا امروز **فقط** در `zod`
-- بودند به سطح دیتابیس می‌آیند تا هر نویسندهٔ دیگری (`seed`، `import-excel`،
-- `adminDb`، مسیر آیندهٔ `API`) هم زیرشان بماند.

-- ۱) دفتر نقدی فقط‌افزودنی است (`CONTRACTS §3`: «ردیف پرداخت ویرایش و حذف
-- نمی‌شود — اصلاح یعنی ردیف تازه»). تا امروز فقط لایهٔ اپ این را نگه می‌داشت.
-- الگو همان `audit_logs` در `0002` است.
REVOKE UPDATE, DELETE ON "payments" FROM lazyass_app;--> statement-breakpoint

-- ۲) قیدهای مالی `payments` — عیناً همان چیزی که `paymentCreateSchema` می‌گوید:
-- مبلغ مثبت، و «پرداخت روش دارد، تخفیف ندارد».
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amount" > 0);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_matches_kind" CHECK (("kind" = 'payment') = ("method" IS NOT NULL));--> statement-breakpoint

-- ۳) نسبت بسته هرگز صفر یا منفی نیست — صفر در تبدیل «واحد خرید به واحد مصرف»
-- تقسیم بر صفر می‌دهد و منفی موجودی را برعکس می‌کند.
ALTER TABLE "consumable_items" ADD CONSTRAINT "consumable_items_pack_ratio_positive" CHECK ("pack_ratio" IS NULL OR "pack_ratio" > 0);--> statement-breakpoint

-- ۴) ایندکس‌هایی که `0019` جا انداخت. بدون اولی هم «خدمت‌های این ویزیت» و هم
-- بررسی `RI` هنگام حذف نوبت روی بزرگ‌ترین جدول `seq scan` می‌شدند.
CREATE INDEX "service_records_tenant_appointment" ON "service_records" USING btree ("tenant_id","appointment_id");--> statement-breakpoint
CREATE INDEX "service_recipes_tenant_item" ON "service_recipes" USING btree ("tenant_id","item_id");
