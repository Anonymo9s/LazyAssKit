import { redirect } from "next/navigation"

import { requirePageRole } from "@/lib/current-user"

/** مسیر قدیمی بازاریابی → داشبورد بازاریابی */
export default async function MarketingPage() {
  await requirePageRole("management", "sales")
  redirect("/basirat")
}
