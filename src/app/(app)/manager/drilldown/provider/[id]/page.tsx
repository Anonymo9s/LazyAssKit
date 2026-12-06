import { requirePageRole } from "@/lib/current-user"
import { DrilldownView } from "../../drilldown-view"

/** Doctors table row → confirmed services for that provider in the window. */
export default async function ManagerProviderDrilldownPage({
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
  return <DrilldownView metric="provider" providerId={id} searchParams={qs.toString()} />
}
