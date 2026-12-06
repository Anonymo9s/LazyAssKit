import { requirePageRole } from "@/lib/current-user"
import { RecallReportView } from "./report-view"

export default async function RecallReportPage() {
  await requirePageRole("management")
  return <RecallReportView />
}
