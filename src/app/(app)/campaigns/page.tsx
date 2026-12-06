import { redirect } from "next/navigation"

import { requirePageRole } from "@/lib/current-user"

/** مسیر قدیمی مدیریت کمپین → SMS Marketing */
export default async function CampaignsPage() {
  await requirePageRole("management", "sales")
  redirect("/sms-marketing")
}
