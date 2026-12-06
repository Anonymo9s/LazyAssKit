// هاب Vishnu Keeper — راهنمای اتصال MCP، صف تحلیل، فعالیت. چت مدل داخل کلینیک نیست.
import { redirect } from "next/navigation"

import { currentUser } from "@/lib/current-user"
import { PageHeader } from "@/components/design-bits"
import { KeeperHub } from "./keeper-hub"

export default async function BaryonPage() {
  const user = await currentUser()
  if (user.role !== "management") redirect("/")

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow="VISHNU KEEPER" title="هاب نگهبان" />
      <div className="flex flex-col gap-4 px-[26px] py-5 max-md:px-4">
        <KeeperHub />
      </div>
    </div>
  )
}
