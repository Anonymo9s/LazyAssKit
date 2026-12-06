import { requirePageRole } from "@/lib/current-user"
import { SmsMarketingView } from "./sms-marketing-view"

/** SMS Marketing — صفحهٔ مستقل؛ ربطی به بصیرت مالک ندارد */
export default async function SmsMarketingPage() {
  await requirePageRole("management", "sales")
  return <SmsMarketingView />
}
