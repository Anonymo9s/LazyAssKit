import { requirePageRole } from "@/lib/current-user"
import { WaitlistView } from "./waitlist-view"

export default async function WaitlistPage() {
  await requirePageRole("management", "secretary")
  return <WaitlistView />
}