import { notFound } from "next/navigation"

import { requirePageRole } from "@/lib/current-user"
import { parseDrilldownMetric } from "@/lib/manager-dashboard-drilldown"
import { DrilldownView } from "../drilldown-view"

/** KPI / summary drill-downs from the manager dashboard. */
export default async function ManagerDrilldownMetricPage({
  params,
  searchParams,
}: {
  params: Promise<{ metric: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requirePageRole("management")
  const { metric: raw } = await params
  const metric = parseDrilldownMetric(raw)
  if (!metric || metric === "service" || metric === "provider") notFound()

  const sp = await searchParams
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(sp)) {
    if (typeof value === "string") qs.set(key, value)
  }

  return <DrilldownView metric={metric} searchParams={qs.toString()} />
}
