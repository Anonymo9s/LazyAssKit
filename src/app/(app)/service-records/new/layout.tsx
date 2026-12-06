import { requirePageRole } from "@/lib/current-user"

/**
 * گاردِ صفحهٔ «ثبت خدمت» (فاز ۴). صفحه خودش `"use client"` است و گاردِ سرور
 * نمی‌گیرد، پس فروش با لینکِ مستقیم فرمی می‌دید که ثبتش `403` می‌داد. همان
 * سه نقشِ `POST /service-records`.
 */
export default async function NewServiceRecordLayout({ children }: { children: React.ReactNode }) {
  await requirePageRole("management", "secretary", "line")
  return children
}
