import { requirePageRole } from "@/lib/current-user"
import { FlowView } from "./flow-view"
import { MyDayView } from "../my-day/my-day-view"

/**
 * «جریان امروز» (`4b`) — خانهٔ پذیرش. کارِ تأیید هم همین‌جاست، نه صفحهٔ جدا
 * (تصمیم مالک ۲۰۲۶-۰۸-۱۱). نقش از سرور می‌آید؛ گارد واقعی `403` سرور است.
 *
 * ⚠️ تا `v1.55` این‌جا فقط `currentUser()` بود و هیچ گاردی نداشت: منو صفحه را
 * از `sales` پنهان می‌کرد ولی خودِ مسیر برای او `200` می‌داد. همان چیزی که
 * `660b554` برای سه صفحهٔ دیگر بست و این‌جا جا ماند.
 */
export default async function FlowPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const user = await requirePageRole("management", "secretary", "line")
  // «امروز» یک صفحه برای هر نقش (v1.76): پزشک همان «روزِ من» را می‌بیند —
  // صف خودش، نه کارت همهٔ ارائه‌دهنده‌ها و پذیرش
  if (user.role === "line") return <MyDayView />
  const { tab } = await searchParams
  return (
    <FlowView
      canConfirm={user.role === "management" || user.role === "secretary"}
      canConfirmBacklog={user.role === "management"}
      initialReception={tab === "reception"}
    />
  )
}
