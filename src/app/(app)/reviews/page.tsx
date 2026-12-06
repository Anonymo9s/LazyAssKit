import { requirePageRole } from "@/lib/current-user"
import { ReviewsView } from "./reviews-view"

export default async function ReviewsPage() {
  await requirePageRole("management", "secretary", "sales")
  return <ReviewsView />
}
