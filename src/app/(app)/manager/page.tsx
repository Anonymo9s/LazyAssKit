import { redirect } from "next/navigation"

import { requirePageRole } from "@/lib/current-user"

/** مسیر قدیمی داشبورد مدیر → داشبورد عملیاتی */
export default async function ManagerPage() {
  await requirePageRole("management")
  redirect("/")
}
