/**
 * حالتِ موجودی یک قلم انبار — یک جا تعریف می‌شود چون دو مصرف‌کننده دارد که
 * باید همیشه یک عدد بدهند: نشانِ ردیفِ صفحهٔ انبار، و نشانِ عددیِ منوی «انبار».
 */
export type StockLevel = "out" | "low" | "ok"

type StockItem = {
  stock: number
  packRatio?: number | null
  minStock?: number | null
  category?: string | null
}

/** «وسایل» موجودی ندارد، فقط تگ محل — پس هیچ‌وقت کسری نیست */
export const EQUIPMENT_CATEGORY = "وسایل"

/**
 * آستانهٔ کسری: `min_stock` اگر ثبت شده باشد، وگرنه صفر — یعنی فقط «تمام‌شده»
 * هشدار می‌گیرد. خالی و صفر برای مدیر یکی نیستند: صفر یعنی تصمیم گرفته، خالی یعنی
 * هنوز حدی نگذاشته.
 */
export function stockThreshold(item: StockItem): number {
  if (item.minStock !== null && item.minStock !== undefined) return item.minStock
  // بدون حد ثبت‌شده فقط «تمام‌شده» هشدار می‌گیرد (تصمیم مالک ۲۰۲۶-۰۹-۳۰): حدسِ
  // قبلی (یک بسته یا پنج واحد) ۱۴۰ قلم را کسری نشان می‌داد که کسی نخواسته بود
  return 0
}

export function stockLevel(item: StockItem): StockLevel {
  if ((item.category ?? null) === EQUIPMENT_CATEGORY) return "ok"
  if (item.stock <= 0) return "out"
  return item.stock < stockThreshold(item) ? "low" : "ok"
}

/** شمارِ قلم‌های کسری‌دار — همان عددی که روی آیتم «انبار» می‌نشیند */
export function lowStockCount(items: StockItem[]): number {
  return items.filter((i) => stockLevel(i) !== "ok").length
}
