import { requirePageRole } from "@/lib/current-user"
import { DrilldownView } from "../../drilldown-view"

/** Sales-detail service row → clients / dates / amounts for that service. */
export default async function ManagerServiceDrilldownPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requirePageRole("management")
  const { id } = await params
  const sp = await searchParams
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(sp)) {
    if (typeof value === "string") qs.set(key, value)
  }
  return <DrilldownView metric="service" serviceId={id} searchParams={qs.toString()} />
}
