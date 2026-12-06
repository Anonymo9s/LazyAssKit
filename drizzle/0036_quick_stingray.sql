-- بن‌بستِ حذفِ قلم انبار (یافتهٔ بازبینی v1.33): هر قلمی که یک‌بار موجودی خورده
-- باشد ردیف `stock_movements` دارد و `NO ACTION` جلوی حذفش را برای همیشه
-- می‌گرفت — بدتر، پیامِ `23503` دروغ می‌گفت «در خدمت مصرف شده».
-- چاره `CASCADE` روی خودِ `FK` است نه `DELETE`ِ برنامه‌ای: دفتر افزودنی می‌ماند
-- (`GRANT` بدون `UPDATE`/`DELETE`) و پاک‌سازی کار پستگرس است.
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_item_id_consumable_items_id_fk";
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_item_id_consumable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."consumable_items"("id") ON DELETE cascade ON UPDATE no action;